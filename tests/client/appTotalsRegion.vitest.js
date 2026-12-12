import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { elements, rendered } from "./ssrRendered.js";

// A totals part (AppNode.vue) is a region named by its label, so a screen reader finds it among a screen's parts; one
// with no label is named Totals. The screen's runtime is a stand-in holding the query's groups.
const DEALS = { id: "t1", key: "deals", label: "Deals", fields: [{ key: "f_stage", label: "Stage", type: "text", options: {} }] };

async function regions(node) {
  const runtime = {
    data: { deals: [{ key: "Won", count: 1 }] },
    loading: new Set(),
    attention: {},
    refusals: {},
    grandTotals: {},
    lists: { deals: { page: 1, sort: "", search: "", total: null, capped: false } },
    screen: { data: { deals: { from: "deals", groupBy: "f_stage" } } },
    busy: { value: false },
    filtering: () => [],
    referenced: () => "deals",
    evaluate: (value) => value,
    queryTable: () => DEALS
  };
  const { html } = await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } });
  return elements(html, /role="region"/u).map((region) => region["aria-label"]);
}

describe("a totals part", () => {
  it("is a region named by its label", async () => {
    expect(await regions({ type: "totals", label: "By stage", rows: "=data.deals" })).toEqual(["By stage"]);
  });

  it("is a region named Totals when it has no label", async () => {
    expect(await regions({ type: "totals", rows: "=data.deals" })).toEqual(["Totals"]);
  });
});
