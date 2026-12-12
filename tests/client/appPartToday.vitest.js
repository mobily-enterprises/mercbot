import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";

// A calendar or timeline left open past midnight (D-140): its today moves on to the new day, in the home's time zone (UTC
// here), read each minute as the app's other clocks are; a view still on the day it opened on moves with it (a new
// month, a new week), and one the person stepped to elsewhere stays where they put it. The clock is the test's.
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
const { default: AppCalendar } = await import("../../src/components/apps/AppCalendar.vue");
const { default: AppTimeline } = await import("../../src/components/apps/AppTimeline.vue");

const tasks = { key: "tasks", fields: [{ key: "title", type: "text", options: {} }, { key: "due", type: "date", options: {} }] };
const runtime = {
  data: { tasks: [] },
  loading: new Set(),
  lists: { tasks: { total: 0 } },
  moves: false,
  referenced: () => "tasks",
  queryTable: () => tasks,
  rowScope: (_rows, record) => ({ values: { row: record } }),
  evaluate: () => "",
  showDays: () => null
};
const mount = (component, node) => bareMountChild(component, () => ({ node: { rows: "=data.tasks", title: "=row.title", ...node }, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-12-31T23:59:30Z"));
});
afterEach(() => vi.useRealTimers());

describe("a calendar open past midnight", () => {
  it("marks the new day today, and its month moves on with it", () => {
    const calendar = mount(AppCalendar, { date: "due" });
    expect([calendar.state().today, calendar.state().heading]).toEqual(["2026-12-31", "December 2026"]);
    vi.advanceTimersByTime(60_000);
    expect([calendar.state().today, calendar.state().heading]).toEqual(["2027-01-01", "January 2027"]);
    calendar.unmount();
  });

  it("keeps the month the person stepped to", () => {
    const calendar = mount(AppCalendar, { date: "due" });
    calendar.state().step(-1);
    vi.advanceTimersByTime(60_000);
    expect([calendar.state().today, calendar.state().heading]).toEqual(["2027-01-01", "November 2026"]);
    calendar.unmount();
  });
});

describe("a timeline open past midnight", () => {
  it("marks the new day today, and its weeks move on with it when a new week starts", () => {
    vi.setSystemTime(new Date("2027-01-03T23:59:30Z"));
    const timeline = mount(AppTimeline, { start: "due" });
    expect([timeline.state().today, timeline.state().days[0]]).toEqual(["2027-01-03", "2026-12-28"]);
    vi.advanceTimersByTime(60_000);
    expect([timeline.state().today, timeline.state().days[0]]).toEqual(["2027-01-04", "2027-01-04"]);
    timeline.unmount();
  });

  it("keeps the weeks the person stepped to", () => {
    vi.setSystemTime(new Date("2027-01-03T23:59:30Z"));
    const timeline = mount(AppTimeline, { start: "due" });
    timeline.state().cursor = "2026-12-14";
    vi.advanceTimersByTime(60_000);
    expect([timeline.state().today, timeline.state().days[0]]).toEqual(["2027-01-04", "2026-12-14"]);
    timeline.unmount();
  });
});
