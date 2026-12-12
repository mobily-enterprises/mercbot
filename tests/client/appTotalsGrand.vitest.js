import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";

// A totals or chart part whose query asks for one figure across every group (AppNode.vue) ends with its Total line:
// the sum of its measure field shown as that field is (money here), or the count of records when the part measures the
// count. The screen's runtime is a stand-in holding the query's groups and its grand total.
const DEALS = { id: "t1", key: "deals", label: "Deals", fields: [{ key: "f_stage", label: "Stage", type: "text", options: {} }, { key: "f_amount", label: "Amount", type: "money", options: {} }] };

async function render(node, grand = { count: 2, total: 125050 }) {
  const runtime = {
    data: { deals: [{ key: "Won", count: 1, total: 100000 }, { key: "Lost", count: 1, total: 25050 }] },
    loading: new Set(),
    attention: {},
    refusals: {},
    grandTotals: grand ? { deals: grand } : {},
    lists: { deals: { page: 1, sort: "", search: "", total: null, capped: false } },
    screen: { data: { deals: { from: "deals", groupBy: "f_stage", sum: "f_amount", grandTotal: true } } },
    busy: { value: false },
    filtering: () => [],
    referenced: () => "deals",
    evaluate: (value) => value,
    queryTable: () => DEALS
  };
  return (await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).text;
}

describe("a totals part's Total line", () => {
  it("ends with the sum of its measure field, shown as money", async () => {
    expect(await render({ type: "totals", label: "By stage", rows: "=data.deals" })).toBe("By stage Won · 1 1,000.00 Lost · 1 250.50 Total 1,250.50");
  });

  it("ends with the count of records when it measures the count", async () => {
    expect(await render({ type: "totals", label: "By stage", rows: "=data.deals", measure: "count" })).toBe("By stage Won · 1 1,000.00 Lost · 1 250.50 Total 2");
  });

  it("has no Total line when its query asks for none", async () => {
    expect(await render({ type: "totals", label: "By stage", rows: "=data.deals" }, null)).toBe("By stage Won · 1 1,000.00 Lost · 1 250.50");
  });
});

describe("a chart part's Total line", () => {
  it("ends with the sum of its measure field, shown as money", async () => {
    expect(await render({ type: "chart", label: "By stage", rows: "=data.deals" })).toBe("By stage Total 1,250.50");
  });

  it("ends with the count of records when it measures the count", async () => {
    expect(await render({ type: "chart", label: "By stage", rows: "=data.deals", measure: "count" })).toBe("By stage Total 2");
  });
});
