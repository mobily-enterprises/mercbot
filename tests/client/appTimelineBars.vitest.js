import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppTimeline from "../../src/components/apps/AppTimeline.vue";
import { elements, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A timeline's bars (AppTimeline.vue, D-140): each from its start to its end in the four weeks shown (from this week's
// Monday, 30 Nov 2026 on 3 Dec), one that starts before them starting at their first day, one that ends after them
// ending at their last, one with no end lasting its day, and one outside them not drawn. Its lanes go by name, a record
// with none in "(none)"; a bar moved to another day moves by the days between; and with nothing in its days it says so.
// The screen's runtime is a stand-in keeping each move; today is the test's.
const TASKS = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "start", type: "date", options: {} }, { key: "end", type: "date", options: {} }, { key: "owner", type: "text", options: {} }] };
const RECORDS = [
  { id: 1, title: "Early", start: "2026-11-28", end: "2026-12-02", owner: "Zoe" },
  { id: 2, title: "Late", start: "2026-12-25", end: "2027-01-05", owner: "Ann" },
  { id: 3, title: "One day", start: "2026-12-10", end: null, owner: null },
  { id: 4, title: "After", start: "2027-02-01", end: "2027-02-03", owner: "Ann" },
  { id: 5, title: "Before", start: "2026-11-01", end: "2026-11-20", owner: "Ann" }
];
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T12:00:00Z"));
});
afterAll(() => vi.useRealTimers());

async function draw({ records = RECORDS, width = 1280, node = {} } = {}) {
  const moves = [];
  const runtime = {
    data: { tasks: records },
    loading: new Set(),
    lists: { tasks: { total: records.length } },
    moves: true,
    referenced: () => "tasks",
    queryTable: () => TASKS,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    move: (path, id, by) => moves.push([path, id, by]),
    showDays: () => null
  };
  const page = await renderedWithPresses(AppTimeline, { node: { rows: "=data.tasks", title: "=row.title", start: "start", end: "end", ...node }, path: "content/0" }, { clientWidth: width, provide: { [APP_SCREEN_KEY]: runtime } });
  return { moves, ...page };
}
/** Each bar drawn, by its title, with the columns it spans. */
const bars = (page) => {
  const titles = page.drawn.filter((each) => each.name === "AppBoardCard").map((card) => card.props.title);
  return elements(page.html, /class="app-timeline__bar"/u).map((bar, index) => [titles[index], /grid-column:([^;]+)/u.exec(bar.style)[1].trim()]);
};

describe("a timeline's bars", () => {
  it("one starting before the weeks shown starts at their first day", async () => {
    expect(bars(await draw()).find(([title]) => title === "Early")).toEqual(["Early", "1 / span 3"]);
  });

  it("one ending after the weeks shown ends at their last day", async () => {
    expect(bars(await draw()).find(([title]) => title === "Late")).toEqual(["Late", "26 / span 3"]);
  });

  it("one with no end lasts its day", async () => {
    expect(bars(await draw()).find(([title]) => title === "One day")).toEqual(["One day", "11 / span 1"]);
  });

  it("records outside the weeks shown aren't drawn", async () => {
    expect(bars(await draw()).map(([title]) => title).sort()).toEqual(["Early", "Late", "One day"]);
  });
});

describe("a timeline's lanes", () => {
  it("go by name, a record with none in (none) first", async () => {
    expect(wordsIn((await draw({ node: { groupBy: "owner" } })).html, /class="mb-text-12 text-on-surface-variant pt-2"/u)).toEqual(["(none)", "Ann", "Zoe"]);
  });
});

describe("a timeline's bar moved", () => {
  it("with its menu to another day moves by the days between", async () => {
    const page = await draw({ records: [RECORDS[2]] });
    pressOf(page.drawn, "AppBoardCard", "One day", "onMove")("2026-12-14");
    expect(page.moves).toEqual([["content/0", 3, 4]]);
  });

  it("dragged to another day moves by the days between", async () => {
    const page = await draw({ records: [RECORDS[2]] });
    pressOf(page.drawn, "AppBoardCard", "One day", "onDrag")();
    page.setup.drop("2026-12-08");
    expect(page.moves).toEqual([["content/0", 3, -2]]);
  });

  it("dragged to its own day moves nothing", async () => {
    const page = await draw({ records: [RECORDS[2]] });
    pressOf(page.drawn, "AppBoardCard", "One day", "onDrag")();
    page.setup.drop("2026-12-10");
    expect(page.moves).toEqual([]);
  });
});

describe("a timeline with nothing in its days", () => {
  it("says there is nothing in these four weeks", async () => {
    expect(wordsIn((await draw({ records: [RECORDS[3]] })).html, /class="mb-text-12 text-on-surface-variant py-4"/u)).toEqual(["Nothing in these four weeks."]);
  });

  it("in a compact window says there is nothing this week", async () => {
    expect(wordsIn((await draw({ records: [RECORDS[3]], width: 390 })).html, /class="mb-text-12 text-on-surface-variant py-4"/u)).toEqual(["Nothing this week."]);
  });
});
