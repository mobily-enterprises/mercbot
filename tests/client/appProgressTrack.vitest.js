import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";

// Progress bars are Material 3's linear indicator: a 4px track with rounded ends, the progress part's and each of a
// totals part's bars alike.
const DEALS = { id: "t1", key: "deals", label: "Deals", fields: [{ key: "f_stage", label: "Stage", type: "text", options: {} }] };
const runtime = {
  data: { deals: [{ key: "Won", count: 3 }, { key: "Lost", count: 1 }] },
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
/** Each bar drawn (never the card's own hidden loading line): its height and whether its ends are rounded. */
async function bars(node) {
  const { html } = await rendered(AppNode, { node, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } });
  return [...html.matchAll(/<div[^>]*class="v-progress-linear [^"]*"[^>]*>/gu)].filter(([tag]) => !tag.includes('aria-hidden="true"')).map(([tag]) => [/height:\s*([\d.]+px)/u.exec(tag)?.[1], /v-progress-linear--rounded\b/u.test(tag)]);
}

describe("a progress bar", () => {
  it("is a 4px rounded track as the progress part", async () => {
    expect(await bars({ type: "progress", label: "Done", value: 40 })).toEqual([["4px", true]]);
  });

  it("is a 4px rounded track for each of a totals part's groups", async () => {
    expect(await bars({ type: "totals", label: "By stage", rows: "=data.deals" })).toEqual([["4px", true], ["4px", true]]);
  });
});
