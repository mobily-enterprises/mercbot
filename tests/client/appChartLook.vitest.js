import { readFileSync } from "node:fs";
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { pieSlices } from "../../src/components/apps/AppChart.vue";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMount, bareMountChild } from "./bareMount.js";

// The card and the skeleton as plain parts naming what they are, and the app's theme and window, so a chart part can be
// mounted without a page (below).
vi.mock("vuetify", async () => {
  const { ref: makeRef } = await import("vue");
  return { useTheme: () => ({ current: makeRef({ dark: false, colors: {} }) }), useDisplay: () => ({ smAndDown: makeRef(false), width: makeRef(1280) }) };
});
vi.mock("vuetify/components/VCard", () => ({ VCard: { name: "VCard", setup: (_props, { slots }) => () => slots.default?.() } }));
vi.mock("vuetify/components/VSkeletonLoader", () => ({ VSkeletonLoader: { name: "VSkeletonLoader", props: { type: String }, setup: () => () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");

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

  // The parts AppNode loads only when a screen shows one, each mounted as a page mounts it before its code has come, with
  // no DOM (each element a plain object): only the chart's shows something meanwhile, and that is a skeleton in its shape.
  it("holds its place with a skeleton while its code loads", async () => {
    const runtime = { data: {}, loading: new Set(), attention: {}, lists: {}, screen: { data: {} }, filtering: () => [], referenced: () => null, queryTable: () => null, evaluate: (setting) => setting };
    const node = bareMountChild(AppNode, () => ({ node: { type: "chart", rows: "=data.totals" }, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
    const parts = Object.values(node.state()).filter((value) => value?.__asyncLoader);
    node.unmount();
    // What each draws the moment it mounts: the component it shows, and that component's own first part.
    const meanwhile = parts.map((part) => {
      const app = bareMount(part);
      const shown = app.instance.subTree;
      const drawn = shown?.component ? [shown.type.name, shown.component.subTree.type.name, shown.component.subTree.props?.type] : null;
      app.unmount();
      return drawn;
    });
    const loading = meanwhile.filter(Boolean);
    expect(loading).toEqual([["AppChartLoading", "VSkeletonLoader", "image"]]);
    const { default: AppChart } = await import("../../src/components/apps/AppChart.vue");
    expect(await parts[meanwhile.findIndex(Boolean)].__asyncLoader()).toBe(AppChart);
  });
});
