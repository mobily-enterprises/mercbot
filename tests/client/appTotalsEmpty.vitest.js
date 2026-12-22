import { describe, expect, it } from "vitest";
import { VIcon } from "vuetify/components/VIcon";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { ICON_PATHS, appGlyph } from "../../src/components/apps/appRuntime.js";
import { rendered } from "./ssrRendered.js";

// Totals and charts with nothing to show have the empty state every list has (Material 3): an icon on its circle and
// the app's own "empty" words; a chart's icon is a chart, money totals' is money, counted totals' a leaderboard.
const SALES = { id: "t1", key: "sales", label: "Sales", fields: [{ key: "f_month", label: "Month", type: "text", options: {} }, { key: "f_amount", label: "Amount", type: "money", options: {} }] };
const runtime = (query) => ({
  data: { sales: [] },
  loading: new Set(),
  attention: {},
  refusals: {},
  grandTotals: {},
  lists: { sales: { page: 1, sort: "", search: "", total: null, capped: false } },
  screen: { data: { sales: { from: "sales", groupBy: "f_month", ...query } } },
  busy: { value: false },
  filtering: () => [],
  referenced: () => "sales",
  evaluate: (value) => value,
  queryTable: () => SALES
});
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
const glyph = async (path) => drawings((await rendered(VIcon, { icon: path })).html);
/** The empty state drawn: its words and its icon's drawing. */
async function emptyState(node, query = {}) {
  const { html } = await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime(query) } });
  const empty = /<div class="app-empty"[\s\S]*?<\/div>/u.exec(html)?.[0] || "";
  return { words: empty.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim(), icon: drawings(empty) };
}

describe("an empty totals part or chart", () => {
  it("says the totals' own empty words beside the money icon when they add up money", async () => {
    expect(await emptyState({ type: "totals", label: "By month", rows: "=data.sales", empty: "No sales yet." }, { sum: "f_amount" })).toEqual({ words: "No sales yet.", icon: await glyph(ICON_PATHS.money) });
  });

  it("shows counted totals' empty words beside the leaderboard icon", async () => {
    expect(await emptyState({ type: "totals", label: "By month", rows: "=data.sales", empty: "No sales yet." })).toEqual({ words: "No sales yet.", icon: await glyph(appGlyph("leaderboard")) });
  });

  it("says the chart's own empty words beside the chart icon", async () => {
    expect(await emptyState({ type: "chart", label: "By month", rows: "=data.sales", empty: "No sales to chart yet." })).toEqual({ words: "No sales to chart yet.", icon: await glyph(ICON_PATHS.chart) });
  });

  it("says the platform's words when the part gives none", async () => {
    expect((await emptyState({ type: "totals", rows: "=data.sales" })).words).toBe("Nothing to count yet.");
  });
});
