import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { rendered, wordsIn } from "./ssrRendered.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";

// An app's edit form with a calculated field (D-78): the total (price × quantity) shows worked out, read-only and marked
// Calculated, is worked out again from what the person types, and is never sent with the record: the server works it
// out on every read. The screen's runtime is a stand-in holding the Orders fixture's Mug (12.50 × 4), whose `run` notes
// the values a button sends; the form's buttons draw nothing here.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const ORDERS = {
  id: "t1", key: "orders", label: "Orders",
  fields: [
    { key: "item", label: "Item", type: "text", options: {} },
    { key: "price", label: "Price", type: "money", options: {} },
    { key: "quantity", label: "Quantity", type: "number", options: {} },
    { key: "total", label: "Total", type: "money", options: { formula: "=price * quantity" } }
  ]
};
const MUG = { id: "4", item: "Mug", price: 1250, quantity: 4, total: 5000 };
const FORM = { type: "form", record: "=data.order", fields: ["item", "price", "quantity", "total"], buttons: [{ type: "button", label: "Save", do: [] }] };

/** The screen's runtime with the Mug, noting what each run of a button sends. */
function screen(sent = []) {
  return {
    data: { order: MUG }, attention: {}, loading: new Set(), people: [], forms: new Map(), busy: { value: false },
    referenced: () => "order", queryTable: () => ORDERS, tableNamed: () => ORDERS, evaluate: () => undefined,
    run: async (steps, { formValues }) => {
      sent.push(formValues);
      return { created: [] };
    }
  };
}

/** The Total field as drawn after `typed` (by field) went into the form: its input's tag and its words. */
async function total(typed = {}) {
  const { html } = await rendered(AppForm, { node: FORM, path: "content/0" }, (setup) => Object.assign(setup.draft, typed), { provide: { [APP_SCREEN_KEY]: screen() } });
  // The field's own input: the first after its mark.
  const [input = ""] = html.slice(html.indexOf('data-testid="app-form-calculated"')).match(/<input[^>]*>/u) ?? [];
  return { input, words: wordsIn(html, /data-testid="app-form-calculated"/u) };
}

describe("an edit form's calculated total", () => {
  it("shows the record's total worked out, read-only, marked Calculated", async () => {
    const { input, words } = await total();
    // Its label twice: Vuetify's outlined field draws it in the field and again in the outline's notch.
    expect([/value="50\.00"/u.test(input), /\sreadonly(=""|\s|>)/u.test(input), words]).toEqual([true, true, ["Total Total Calculated"]]);
  });

  it("is worked out again from the quantity as it's typed", async () => {
    const { input } = await total({ quantity: "6" });
    expect(/value="75\.00"/u.test(input)).toBe(true);
  });

  it("is never sent with what the form's button saves", async () => {
    const sent = [];
    const form = bareMountChild(AppForm, () => ({ node: FORM, path: "content/0" }), { [APP_SCREEN_KEY]: screen(sent) });
    form.state().draft.quantity = "6";
    await form.state().submit("content/0/buttons/0/do");
    expect(sent).toEqual([{ item: "Mug", price: 1250, quantity: 6 }]);
    form.unmount();
  });
});
