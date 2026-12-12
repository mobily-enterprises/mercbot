import { describe, expect, it } from "vitest";
import { rendered } from "./ssrRendered.js";

// A spending report's chart by day (D-76) says each day's figure in words for screen readers; a day whose AI calls'
// cost is partly or wholly unknown says so, never $0 (D-272). The bars draw what's known.
const { default: MercbotSpendingChart } = await import("../../src/components/mercbot/MercbotSpendingChart.vue");

describe("a spending report's chart", () => {
  it("says each day's spending, with uses of unknown cost counted apart, never as $0", async () => {
    const days = [
      { day: "2026-12-01", spentNano: 1_500_000_000, unknownCalls: 0 },
      { day: "2026-12-02", spentNano: 500_000_000, unknownCalls: 2 },
      { day: "2026-12-03", spentNano: 0, unknownCalls: 1 }
    ];
    const { html } = await rendered(MercbotSpendingChart, { days });
    const label = /aria-label="([^"]*)"/u.exec(html)?.[1].replace(/&#39;/gu, "'");
    expect(label).toBe("Bar chart of spending by day: Dec 1 $1.50, Dec 2 $0.50 + unknown, Dec 3 Unknown");
  });
});
