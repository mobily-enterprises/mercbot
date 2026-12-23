import { beforeEach, describe, expect, it, vi } from "vitest";
import { rule, stylesOf } from "./componentStyles.js";
import { rendered, textOf } from "./ssrRendered.js";

// Quality pass: a spending report moved to another period shows its shape while that period's figures come, never the
// period before's figures under the new one's name; read again for the same period (the home's news), it keeps its
// figures until the new ones come, so nothing jumps. The report route is a stand-in answering when the test says.
const api = vi.hoisted(() => ({ asked: [], answers: [] }));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return {
    ...real,
    accountApi: { ...real.accountApi, spending: (range) => new Promise((resolve) => { api.asked.push(range); api.answers.push(resolve); }) }
  };
});
vi.mock("../../src/components/mercbot/MercbotSpendingChart.vue", () => ({ default: { render: () => null } }));
const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");

const REPORT = { scope: "home", totalNano: 4_000_000_000, byKind: [{ kind: "ai", name: "AI", spentNano: 4_000_000_000, calls: 3 }], byBot: [], byPerson: [], byDay: [], daysKept: true };
// A page rendered on the server runs only its first read's watcher: a test starts the read a period's change would.
beforeEach(() => {
  api.asked = [];
  api.answers = [];
});
/** The report's Total figure, or "" when none is drawn. */
const total = (html) => textOf(/data-testid="report-total"[^>]*>([^<]*)</u.exec(html)?.[1] || "");

describe("a spending report moved to another period", () => {
  it("shows the report's shape while the new period's figures come, not the last period's figures", async () => {
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      api.answers[0](REPORT);
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
      setup.step(-1);
      setup.load();
    });
    expect([total(html), html.includes("mb-report__loading")]).toEqual(["", true]);
  });

  it("keeps its figures while the same period is read again", async () => {
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      api.answers[0](REPORT);
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
      setup.load();
    });
    expect([total(html), html.includes("mb-report__loading")]).toEqual(["$4.00", false]);
  });
});

// Review: two reads of the same period can overlap (the home's news during a read, or Try again): only the latest
// read's answer counts, and the report stays busy until it comes.
describe("a spending report read twice for the same period", () => {
  it("shows the latest read's figures when the older read answers last", async () => {
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      setup.load();
      api.answers[1](REPORT);
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
      await api.answers[0]({ ...REPORT, totalNano: 9_000_000_000 });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(total(html)).toBe("$4.00");
  });

  it("stays busy until the latest read answers", async () => {
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      setup.load();
      api.answers[0](REPORT);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(/data-testid="spending"[^>]*aria-busy="([^"]*)"/u.exec(html)?.[1]).toBe("true");
  });
});

describe("a spending report's bots and people", () => {
  it("say a cost that's unknown beside what's known, never $0 (D-272)", async () => {
    const report = {
      ...REPORT,
      byBot: [{ botId: "1", name: "Scout", spentNano: 500_000_000, calls: 4, unknownCalls: 2 }],
      byPerson: [{ userId: "2", name: "Olive", spentNano: 500_000_000, calls: 3, unknownCalls: 1 }, { userId: "3", name: "Max", spentNano: 0, calls: 1, unknownCalls: 1 }]
    };
    const { html } = await rendered(MercbotSpendingReport, {}, async (setup) => {
      await vi.waitFor(() => expect(api.answers.length).toBe(1));
      api.answers[0](report);
      await vi.waitFor(() => expect(setup.report).not.toBe(null));
    });
    const amounts = [...html.matchAll(/class="mb-report__amount"[^>]*>([^<]*)</gu)].map((match) => textOf(match[1]));
    expect(amounts).toEqual(["$4.00", "$0.50 + unknown", "$0.50 + unknown", "Unknown"]);
  });
});

// The period's arrows at its ends are disabled as docs/ui-style.md section 1 says: their icon on-surface at 38% (they have
// no fill), never the button faded by its opacity.
describe("a spending report's period arrows", () => {
  it("draw disabled in on-surface at 38%, not faded", () => {
    expect(rule(stylesOf("MercbotSpendingReport.vue"), ".mb-report__step:disabled")).toEqual({ color: "rgba(var(--v-theme-on-surface), 0.38)", cursor: "default" });
  });
});
