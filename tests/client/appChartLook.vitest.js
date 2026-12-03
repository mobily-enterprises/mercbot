import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { pieSlices } from "../../src/components/apps/AppChart.vue";

// A chart part (D-35) as the templates' review found it (UI pass): a pie of one slice drew its border as a seam from
// its centre to twelve o'clock; a chart drawn wider than its card ran out of it at 1280 (Insights, Costs); and a chart
// whose code was still on its way left an empty card (a blank pie in one scheme).
describe("a pie", () => {
  it("parts its slices with the card's colour, and draws one slice whole, without a seam", () => {
    expect(pieSlices([64.2], "#F3F3FA")).toEqual({ borderColor: "#F3F3FA", borderWidth: 0 });
    expect(pieSlices([64.2, 0], "#F3F3FA")).toEqual({ borderColor: "#F3F3FA", borderWidth: 0 });
    expect(pieSlices([150, 64.2], "#F3F3FA")).toEqual({ borderColor: "#F3F3FA", borderWidth: 2 });
  });
});

describe("a chart's box", () => {
  const source = (file) => readFileSync(new URL(`../../src/components/apps/${file}`, import.meta.url), "utf8");
  it("never draws past its card: it shrinks with it and clips", () => {
    const box = /\.app-chart\s*\{([^}]*)\}/u.exec(source("AppChart.vue"))?.[1] || "";
    expect(["min-width: 0", "overflow: hidden"].map((rule) => box.includes(rule))).toEqual([true, true]);
  });

  it("holds its place with a skeleton while its code loads", () => {
    expect(/const AppChart = defineAsyncComponent\(\{[^)]*loadingComponent/u.test(source("AppNode.vue").replace(/\n/gu, " "))).toBe(true);
  });
});
