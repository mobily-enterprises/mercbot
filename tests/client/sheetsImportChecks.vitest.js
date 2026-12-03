import { describe, expect, it, vi } from "vitest";

// A spreadsheet import (D-35) is checked page by page (500 rows each) before anything is written: the checks go 3 at a
// time, so a file of 2,500 rows waits for 2 rounds of checks, not 5 one after another (Speed pass, A-4), and their errors
// keep the file's order; the writes still go one after another. The import route is a stand-in that answers when the
// test says, finding an error on the rows it's told to.
const world = vi.hoisted(() => ({ waiting: [], inFlight: 0, most: 0, written: 0 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    importRecords: (key, page) => new Promise((resolve) => {
      world.inFlight += 1;
      world.most = Math.max(world.most, world.inFlight);
      const answer = () => {
        world.inFlight -= 1;
        if (!page.dryRun) world.written += 1;
        resolve({ imported: page.rows.length, errors: page.dryRun && page.firstRow % 1000 === 2 ? [`Row ${page.firstRow}: no name`] : [] });
      };
      world.waiting.push(answer);
    })
  }
}));
const { importRows } = await import("../../src/components/apps/sheets.js");

const flush = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};
const columns = [{ id: "f1", key: "name", label: "Name", type: "text", options: {} }];

describe("a spreadsheet import's checks", () => {
  it("go 3 pages at a time, 2 rounds for 5 pages, with the errors in the file's order and nothing written", async () => {
    const rows = Array.from({ length: 2500 }, (_, at) => [`Person ${at + 1}`]);
    const done = importRows("people", { name: "people.csv" }, rows, columns);
    let rounds = 0;
    while (world.waiting.length) {
      rounds += 1;
      const answers = world.waiting.splice(0);
      answers.reverse().forEach((answer) => answer());
      await flush();
    }
    expect([await done, rounds, world.most, world.written]).toEqual([{ imported: 0, errors: ["Row 2: no name", "Row 1002: no name", "Row 2002: no name"] }, 2, 3, 0]);
  });
});
