import { describe, expect, it } from "vitest";
import { rendered } from "./ssrRendered.js";

// A spending report's chart by day (D-76): hovering a bar says the day's figure, its uses of unknown cost counted apart
// (D-272), and the axis beside the bars counts money. The chart's options are read as Chart.js is given them.
const { default: MercbotSpendingChart } = await import("../../src/components/mercbot/MercbotSpendingChart.vue");

const DAYS = [
  { day: "2026-12-01", spentNano: 1_500_000_000, unknownCalls: 0 },
  { day: "2026-12-02", spentNano: 500_000_000, unknownCalls: 2 },
  { day: "2026-12-03", spentNano: 0, unknownCalls: 1 }
];
const chartOptions = async () => (await rendered(MercbotSpendingChart, { days: DAYS })).setup.options;

describe("a spending report's chart", () => {
  it("says a hovered day's figure, with uses of unknown cost counted apart", async () => {
    const { label } = (await chartOptions()).plugins.tooltip.callbacks;
    expect([0, 1, 2].map((dataIndex) => label({ dataIndex }))).toEqual(["$1.50", "$0.50 + unknown", "Unknown"]);
  });

  it("counts money along the axis beside its bars", async () => {
    const { callback } = (await chartOptions()).scales.y.ticks;
    expect([callback(0), callback(1.2), callback(15)]).toEqual(["$0.00", "$1.20", "$15.00"]);
  });
});
