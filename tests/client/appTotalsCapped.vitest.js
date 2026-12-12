import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";

// A screen's totals answer at most 100 groups (D-164, amended 2026-12-12): a totals or chart part past them says which
// it shows, never silently.
async function render(node, query, capped) {
  const runtime = {
    data: { sales: [{ key: "Mugs", count: 3 }, { key: "Desks", count: 1 }] },
    loading: new Set(),
    attention: {},
    refusals: {},
    grandTotals: {},
    lists: { sales: { page: 1, sort: "", search: "", total: null, capped } },
    screen: { data: { sales: query } },
    busy: { value: false },
    filtering: () => [],
    referenced: () => "sales",
    evaluate: (value) => String(value).replace(/^=/u, ""),
    queryTable: () => null
  };
  return (await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).text;
}

const TOTALS = { type: "totals", label: "By item", rows: "=data.sales" };
const CHART = { type: "chart", label: "By item", rows: "=data.sales" };
const BY_ITEM = { from: "sales", groupBy: "item" };
const BY_MONTH = { from: "sales", groupBy: "sold_on", by: "month" };

// The part's whole words, rows and note, so a dropped row or a note in the wrong place shows: a totals row is its group,
// its count and its total ("Mugs · 3 3"); a chart draws its rows, with no words of their own on the server.
describe("a screen's totals past 100 groups", () => {
  it("a totals part says only the 100 largest are shown", async () => {
    expect(await render(TOTALS, BY_ITEM, true)).toBe("By item Mugs · 3 3 Desks · 1 1 There are more. Only the 100 largest are shown.");
  });

  it("a chart part says only the 100 largest are shown", async () => {
    expect(await render(CHART, BY_ITEM, true)).toBe("By item There are more. Only the 100 largest are shown.");
  });

  it("totals by period say only the 100 newest are shown", async () => {
    expect(await render(TOTALS, BY_MONTH, true)).toBe("By item Mugs · 3 3 Desks · 1 1 There are more. Only the 100 newest are shown.");
  });

  it("a totals or chart part with every group says nothing of more", async () => {
    expect(await render(TOTALS, BY_ITEM, false)).toBe("By item Mugs · 3 3 Desks · 1 1");
    expect(await render(CHART, BY_ITEM, false)).toBe("By item");
  });
});
