import { beforeEach, describe, expect, it, vi } from "vitest";

// A spreadsheet import (D-35) goes in whole (decision of 2026-12-12): the file's rows in one request, which the server
// checks and writes in one transaction, so a row refused as it's written, however far into the file, leaves nothing of
// it. A file the server wouldn't take (more than 10,000 rows, or more than 20 MB to send) is refused in words before it
// is sent. The import route is a stand-in that refuses the row it's told to as it's written and otherwise adds every
// row, counting them.
const world = vi.hoisted(() => ({ sent: [], written: 0, refuse: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    importRecords: async (key, body) => {
      world.sent.push({ key, ...body, rows: body.rows.length });
      // Refused as it's written (a value someone took meanwhile), never by a check before.
      const at = body.dryRun ? -1 : body.rows.findIndex((row) => row.f1 === world.refuse);
      if (at >= 0) return { imported: 0, errors: [{ row: body.firstRow + at, message: "Name: another record already has that, and each record's must be different." }] };
      if (!body.dryRun) world.written += body.rows.length;
      return { imported: body.dryRun ? 0 : body.rows.length, errors: [] };
    }
  }
}));
const { importProblemsLead, importRows } = await import("../../src/components/apps/sheets.js");

const columns = [{ id: "f1", key: "name", label: "Name", type: "text", options: {} }];
const people = (count) => Array.from({ length: count }, (_, at) => [`Person ${at + 1}`]);

describe("a spreadsheet import", () => {
  beforeEach(() => Object.assign(world, { sent: [], written: 0, refuse: null }));

  it("sends a file of 2,500 rows in one request, written there, with nothing checked before it", async () => {
    expect(await importRows("people", { name: "people.csv" }, people(2500), columns)).toEqual({ imported: 2500, errors: [] });
    expect([world.sent, world.written]).toEqual([[{ key: "people", rows: 2500, firstRow: 2, file: "people.csv" }], 2500]);
  });

  it("adds nothing when a row past the first 2,000 is refused as it's written", async () => {
    world.refuse = "Person 2300";
    expect(await importRows("people", { name: "people.csv" }, people(2500), columns)).toEqual({
      imported: 0,
      errors: [{ row: 2301, message: "Name: another record already has that, and each record's must be different." }]
    });
    expect([world.sent.length, world.written]).toEqual([1, 0]);
  });

  it("refuses a file of more than 10,000 rows in words, sending nothing", async () => {
    expect(await importRows("people", { name: "people.csv" }, people(10001), columns)).toEqual({
      imported: 0,
      errors: [],
      refused: "This file has 10,001 rows, and an import takes at most 10,000: split it into smaller files."
    });
    expect(world.sent).toEqual([]);
  });

  it("refuses a file of more than 20 MB to send in words, sending nothing", async () => {
    expect(await importRows("people", { name: "people.csv" }, [["x".repeat(20 * 1024 * 1024)]], columns)).toEqual({
      imported: 0,
      errors: [],
      refused: "This file is more than 20 MB to send: split it into smaller files."
    });
    expect(world.sent).toEqual([]);
  });
});

// The server names at most 20 rows with problems and stops looking there (dataGate.js importRecords), and the Data tab
// lists at most 20: a list cut there says it's the first 20, so fixing them isn't taken for fixing the file.
describe("an import's rows with problems", () => {
  const problems = (count) => Array.from({ length: count }, (_, at) => ({ row: at + 2, message: "Name is required" }));

  it("ask to fix them when fewer than 20 are listed", () => {
    expect(importProblemsLead(problems(19))).toBe("Nothing was imported. Fix these rows and try again:");
  });

  it("say they are the first 20 and the file may have more when 20 are listed", () => {
    expect(importProblemsLead(problems(20))).toBe("Nothing was imported. These are the first 20 rows with problems; the file may have more. Fix them and try again:");
  });
});
