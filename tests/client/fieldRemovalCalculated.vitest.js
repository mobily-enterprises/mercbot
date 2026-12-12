import { describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";
import { rendered, wordsIn } from "./ssrRendered.js";

// Removing a field calculated fields are worked out from (D-35, D-78): the removal warns that each of them will show "—"
// until the Builder changes its formula. The field routes are stand-ins answering what uses Quantity of Orders; the
// removal reads it as it's shown (onMounted, as the server render's prefetch).
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "FieldRemoval" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const server = vi.hoisted(() => ({ impact: null }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: { fieldImpact: async () => server.impact }
}));
const { default: FieldRemoval } = await import("../../src/components/apps/FieldRemoval.vue");

const QUANTITY = { field: { id: "f_qty", label: "Quantity", obsolete: false }, table: { label: "Orders" }, uses: [] };

/** The warning the removal of Quantity shows, once its check answered with `calculated`. */
async function warning(calculated) {
  server.impact = { ...QUANTITY, calculated };
  const { html } = await rendered(FieldRemoval, { fieldId: "f_qty" }, () => promiseSteps());
  return wordsIn(html, /class="v-alert[\s"]/u);
}

describe("removing a field a calculated field is worked out from", () => {
  it("warns that the one calculated field will show “—” until its formula changes", async () => {
    expect(await warning([{ key: "total", label: "Total" }])).toEqual(["Total is worked out from it, and will show “—” until the Builder changes its formula."]);
  });

  it("names every calculated field worked out from it, which will show “—” until their formulas change", async () => {
    expect(await warning([{ key: "total", label: "Total" }, { key: "tax", label: "Tax" }]))
      .toEqual(["Total, Tax are worked out from it, and will show “—” until the Builder changes their formulas."]);
  });

  it("warns of nothing when no calculated field is worked out from it", async () => {
    expect(await warning([])).toEqual([]);
  });
});
