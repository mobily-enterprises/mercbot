import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PLACE_ALERT, elements, rendered, textOf, wordsIn } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";

// A spending report (MercbotSpendingReport.vue, D-76) as each of its own rules shows: an answer for a period the person
// has left is dropped, a member's own report is named theirs, a bot or person that's gone is named so, a custom range
// that can't be reported says why, the arrows stop at today's period and, for a day or a week, at the first whose daily
// totals are kept (13 months), a period with nothing spent says so, and an older month says why it has no chart. Today
// is 12 December 2026 (UTC) on the test's clock; the report route is a stand-in answering or refusing when the test says.
const api = vi.hoisted(() => ({ asked: [], answers: [] }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: {
      ...real.accountApi,
      spending: (range) => new Promise((resolve, reject) => {
        api.asked.push({ from: range.from, to: range.to });
        api.answers.push({ resolve, reject });
      })
    }
  };
});
vi.mock("../../src/components/mercbot/MercbotSpendingChart.vue", () => ({ default: { render: () => null } }));
const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");

const REPORT = { scope: "home", totalNano: 4_000_000_000, byKind: [{ kind: "ai", name: "AI", spentNano: 4_000_000_000, calls: 3 }], byBot: [], byPerson: [], byDay: [], daysKept: true };
const answer = (report) => ({ ...REPORT, ...report });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-12T12:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

/** The route's reads, forgotten as a report is shown again. */
function newPage() {
  api.asked = [];
  api.answers = [];
}
/** The report once its first read is answered with `report`, after `drive` did what the person would. */
function reportShowing(report, drive = () => {}) {
  newPage();
  return rendered(MercbotSpendingReport, {}, async (setup) => {
    await vi.waitFor(() => expect(api.answers.length).toBe(1));
    api.answers[0].resolve(report);
    await vi.waitFor(() => expect(setup.report).not.toBe(null));
    await drive(setup);
  });
}
const total = (html) => wordsIn(html, /data-testid="report-total"/u)[0] ?? "";
const names = (html) => wordsIn(html, /class="mb-report__name"/u);
const arrows = (html) => elements(html, /class="mb-report__step"/u).map((arrow) => [arrow["aria-label"], "disabled" in arrow ? "disabled" : "enabled"]);

describe("an answer for a period the person has left", () => {
  /** The report after stepping back a month while the first read is on its way, the older read answered last. */
  function answeredLate(older) {
    newPage();
    return rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      setup.step(-1);
      setup.load();
      api.answers[1].resolve(answer({ totalNano: 2_000_000_000 }));
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
      older(api.answers[0]);
      // The older answer comes in as a promise's answer, with no timer.
      await promiseSteps();
    });
  }

  it("is dropped when it comes after the newer period's figures", async () => {
    const { html, setup } = await answeredLate((older) => older.resolve(REPORT));
    expect([api.asked, total(html), setup.range.label]).toEqual([
      [{ from: "2026-12-01", to: "2026-12-31" }, { from: "2026-11-01", to: "2026-11-30" }], "$2.00", "November 2026"
    ]);
  });

  it("is dropped when it's a refusal, saying nothing of it", async () => {
    const { html } = await answeredLate((older) => older.reject(Object.assign(new Error("Only the home's owners can see this."), { status: 403 })));
    expect([total(html), PLACE_ALERT.test(html), textOf(html).includes("Only the home's owners")]).toEqual(["$2.00", false, false]);
  });
});

describe("a member's own spending report", () => {
  it("is named theirs and says it's what their bots did for them, with no one else's rows", async () => {
    const { html } = await reportShowing(answer({ scope: "own", byBot: [{ botId: "1", name: "Scout", spentNano: 4_000_000_000 }] }));
    expect(wordsIn(html, /class="mb-set-group"/u)).toEqual(["Your spending"]);
    expect(wordsIn(html, /class="mb-set-row__description"/u)).toEqual(["What your bots did for you, by day in UTC."]);
    expect(wordsIn(html, /class="mb-set-row mb-report__part"/u)).toEqual(["By kind", "By bot"]);
  });

  it("is the home's for its owners and admins, with the people", async () => {
    const { html } = await reportShowing(REPORT);
    expect(wordsIn(html, /class="mb-set-group"/u)).toEqual(["Spending"]);
    expect(wordsIn(html, /class="mb-set-row__description"/u)).toEqual(["Everyone in this home, by day in UTC."]);
    expect(wordsIn(html, /class="mb-set-row mb-report__part"/u)).toEqual(["By kind", "By bot", "By person"]);
  });
});

describe("a spending report's rows for what's gone", () => {
  it("name a deleted bot, use for no bot, and someone who left", async () => {
    const { html } = await reportShowing(answer({
      byBot: [{ botId: "4", name: null, spentNano: 3_000_000_000 }, { botId: null, name: null, spentNano: 1_000_000_000 }],
      byPerson: [{ userId: "9", name: null, spentNano: 4_000_000_000 }]
    }));
    expect(names(html)).toEqual(["AI", "A deleted bot", "Not for a bot", "Someone who left"]);
  });
});

describe("a custom range that can't be reported", () => {
  it("says the last day comes before the first, and offers no CSV", async () => {
    const { html } = await reportShowing(REPORT, (setup) => {
      setup.period = "custom";
      setup.custom = { from: "2026-01-02", to: "2026-01-01" };
    });
    expect(wordsIn(html, /role="alert"/u)).toEqual(["The last day comes before the first."]);
    expect(html.includes('data-testid="spending-csv"')).toBe(false);
  });

  it("says nothing from the first day whose daily totals are kept", async () => {
    const { html } = await reportShowing(REPORT, (setup) => {
      setup.period = "custom";
      setup.custom = { from: "2025-12-01", to: "2025-12-31" };
    });
    expect(wordsIn(html, /role="alert"/u)).toEqual([]);
    expect(html.includes('data-testid="spending-csv"')).toBe(true);
  });

  it("says a day before them is for Month", async () => {
    const { html } = await reportShowing(REPORT, (setup) => {
      setup.period = "custom";
      setup.custom = { from: "2025-11-30", to: "2025-12-31" };
    });
    expect(wordsIn(html, /role="alert"/u)).toEqual(["Day-by-day totals are kept 13 months: for an older month, choose Month."]);
  });
});

describe("a spending report's arrows", () => {
  it("stop at Later on the month that holds today", async () => {
    expect(arrows((await reportShowing(REPORT)).html)).toEqual([["Earlier", "enabled"], ["Later", "disabled"]]);
  });

  it("go Later again from the month before", async () => {
    expect(arrows((await reportShowing(REPORT, (setup) => setup.step(-1))).html)).toEqual([["Earlier", "enabled"], ["Later", "enabled"]]);
  });

  it("stop at Later on today, by the day", async () => {
    expect(arrows((await reportShowing(REPORT, (setup) => { setup.period = "day"; })).html)).toEqual([["Earlier", "enabled"], ["Later", "disabled"]]);
  });

  it("stop at Earlier on the first day whose daily totals are kept", async () => {
    const at = (day) => reportShowing(REPORT, (setup) => {
      setup.period = "day";
      setup.anchor = new Date(`${day}T12:00:00.000Z`);
    });
    expect([arrows((await at("2025-12-01")).html), arrows((await at("2025-12-02")).html)])
      .toEqual([[["Earlier", "disabled"], ["Later", "enabled"]], [["Earlier", "enabled"], ["Later", "enabled"]]]);
  });

  it("stop at Earlier on the first week whose daily totals are all kept", async () => {
    const at = (day) => reportShowing(REPORT, (setup) => {
      setup.period = "week";
      setup.anchor = new Date(`${day}T12:00:00.000Z`);
    });
    // The week of Monday 1 December 2025 is the first wholly kept; the week before starts on 24 November.
    expect([arrows((await at("2025-12-01")).html)[0], arrows((await at("2025-12-08")).html)[0]]).toEqual([["Earlier", "disabled"], ["Earlier", "enabled"]]);
  });

  it("go Earlier by the month past the daily totals, as far as there are months", async () => {
    const { html } = await reportShowing(REPORT, (setup) => { setup.anchor = new Date("2025-01-15T12:00:00.000Z"); });
    expect(arrows(html)[0]).toEqual(["Earlier", "enabled"]);
  });
});

describe("a period with nothing spent", () => {
  it("says nothing was spent, with no rows", async () => {
    const { html } = await reportShowing(answer({ totalNano: 0, byKind: [] }));
    expect([total(html), wordsIn(html, /class="mb-set-row mb-report__hint"/u), names(html)]).toEqual(["$0.00", ["Nothing was spent in this period."], []]);
  });
});

describe("a month older than the daily totals", () => {
  it("is described as the whole month, and says why it has no chart", async () => {
    const { html } = await reportShowing(answer({ daysKept: false }));
    expect(wordsIn(html, /class="mb-set-row__description"/u)).toEqual(["Everyone in this home, the whole month in UTC."]);
    expect(wordsIn(html, /class="mb-set-row mb-report__hint"/u))
      .toEqual(["Day-by-day totals are kept 13 months; older months keep only their monthly totals, so there's no chart."]);
  });
});
