import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { useTimeZoneSource } from "@local/apps/shared";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppCalendar from "../../src/components/apps/AppCalendar.vue";
import { elements, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A calendar's cards moved (AppCalendar.vue, D-140): a card moved to another day, dragged or with its menu, moves its
// record's date by the days between, an all-day record's counted from its own (UTC) day; one dropped on its own day
// moves nothing. Its heading names its month or week, its arrows say which they step, and a compact window's month with
// nothing in it says so. The screen's runtime is a stand-in keeping each move; today (3 Dec 2026) is the test's.
const EVENTS = { key: "events", fields: [{ key: "title", type: "text", options: {} }, { key: "starts", type: "datetime", options: {} }, { key: "all_day", type: "yesno", options: {} }] };
const DENTIST = { id: 1, title: "Dentist", starts: "2026-12-03T09:00:00.000Z", all_day: false };
const GALA = { id: 2, title: "Swim gala", starts: "2026-12-03T12:00:00.000Z", all_day: true };
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-03T10:00:00Z"));
});
afterAll(() => vi.useRealTimers());
afterEach(() => useTimeZoneSource(() => "UTC"));

async function draw({ records = [DENTIST], span, width = 1280, drive } = {}) {
  const moves = [];
  const runtime = {
    data: { events: records },
    loading: new Set(),
    lists: { events: { total: records.length } },
    moves: true,
    referenced: () => "events",
    queryTable: () => EVENTS,
    rowScope: (_rows, record) => ({ values: { row: record } }),
    evaluate: () => "",
    move: (path, id, by) => moves.push([path, id, by]),
    showDays: () => null
  };
  const node = { rows: "=data.events", title: "=row.title", date: "starts", ...(span ? { span } : {}) };
  const page = await renderedWithPresses(AppCalendar, { node, path: "content/0" }, { clientWidth: width, provide: { [APP_SCREEN_KEY]: runtime }, drive });
  return { moves, ...page };
}

describe("a calendar's card moved", () => {
  it("dropped on another day moves its date by the days between", async () => {
    const page = await draw({ span: "week" });
    pressOf(page.drawn, "AppBoardCard", "Dentist", "onDrag")();
    page.setup.drop("2026-12-05");
    expect(page.moves).toEqual([["content/0", 1, 2]]);
  });

  it("dropped on its own day moves nothing", async () => {
    const page = await draw({ span: "week" });
    pressOf(page.drawn, "AppBoardCard", "Dentist", "onDrag")();
    page.setup.drop("2026-12-03");
    expect(page.moves).toEqual([]);
  });

  it("with its menu to another day moves its date by the days between", async () => {
    const page = await draw({ span: "week" });
    pressOf(page.drawn, "AppBoardCard", "Dentist", "onMove")("2026-12-01");
    expect(page.moves).toEqual([["content/0", 1, -2]]);
  });

  it("an all-day record moves by the days from its own day, east of UTC+12 too", async () => {
    useTimeZoneSource(() => "Pacific/Auckland");
    const page = await draw({ records: [GALA], span: "week" });
    pressOf(page.drawn, "AppBoardCard", "Swim gala", "onDrag")();
    page.setup.drop("2026-12-05");
    expect(page.moves).toEqual([["content/0", 2, 2]]);
  });
});

describe("a calendar's heading", () => {
  it("names its month, its arrows stepping a month", async () => {
    const { html } = await draw();
    expect([wordsIn(html, /class="mb-text-18 flex-grow-1"/u), elements(html, /aria-label="(Previous|Next) (month|week)"/u).map((arrow) => arrow["aria-label"])]).toEqual([["December 2026"], ["Previous month", "Next month"]]);
  });

  it("names its week, its arrows stepping a week", async () => {
    const { html } = await draw({ span: "week" });
    expect([wordsIn(html, /class="mb-text-18 flex-grow-1"/u), elements(html, /aria-label="(Previous|Next) (month|week)"/u).map((arrow) => arrow["aria-label"])]).toEqual([["Nov 30 – Dec 6, 2026"], ["Previous week", "Next week"]]);
  });
});

describe("a compact window's month", () => {
  it("with nothing in it, today in another month, says so", async () => {
    const { html } = await draw({ width: 390, drive: (setup) => setup.step(1) });
    expect(wordsIn(html, /class="mb-text-13 text-on-surface-variant my-4"/u)).toEqual(["Nothing this month."]);
  });

  it("with nothing in it but today shows today", async () => {
    const { html } = await draw({ records: [], width: 390 });
    expect([wordsIn(html, /class="mb-text-13 text-on-surface-variant my-4"/u), elements(html, /data-testid="app-calendar-day"/u).map((day) => day["aria-label"])]).toEqual([[], ["Thursday, December 3"]]);
  });
});
