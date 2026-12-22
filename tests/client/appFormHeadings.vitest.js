import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { longForm } from "../../src/components/apps/appDialogs.js";
import { rendered } from "./ssrRendered.js";

// A long form's section headings (AppForm.vue): `{ "heading": "Delivery" }` among its fields is drawn in its place as
// Material 3's title-small subheader, a heading of its own, and never counts as a field; one with no field shown under it
// isn't drawn. A form with a field that must be
// filled in starts by saying what its mark means: "* indicates required". The screen's runtime is a stand-in.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const orders = {
  id: "t1",
  key: "orders",
  label: "Orders",
  fields: [
    { key: "name", label: "Name", type: "text", options: { required: true } },
    { key: "street", label: "Street", type: "text", options: {} },
    { key: "town", label: "Town", type: "text", options: {} }
  ]
};
const runtime = { data: {}, loading: new Set(), people: [], forms: new Map(), referenced: () => null, queryTable: () => orders, tableNamed: () => orders, evaluate: (setting) => setting };
const draw = async (fields) => (await rendered(AppForm, { node: { type: "form", table: "orders", fields }, path: "content/0" }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } })).html;
/** The form's headings and field labels, in the order drawn. */
const outline = (html) => [...html.matchAll(/<h3 class="app-form__heading"[^>]*>([^<]*)<\/h3>|<label class="v-label v-field-label(?! v-field-label--floating)[^"]*"[^>]*>([\s\S]*?)<\/label>/gu)]
  .map(([, heading, label]) => (heading ? `# ${heading}` : label.replace(/<!--.*?-->/gu, "")));

describe("a form's section headings", () => {
  it("are drawn in their places among the fields, as headings", async () => {
    expect(outline(await draw(["street", { heading: "Delivery" }, "town"]))).toEqual(["Street", "# Delivery", "Town"]);
  });

  it("aren't drawn when every field under them is hidden", async () => {
    expect(outline(await draw(["street", { heading: "Delivery" }, { field: "town", showIf: "=false" }]))).toEqual(["Street"]);
  });

  it("aren't drawn with no field after them", async () => {
    expect(outline(await draw(["street", { heading: "Delivery" }]))).toEqual(["Street"]);
  });

  it("aren't fields: a dialog's form of two fields and a heading is still short", () => {
    const tableOf = () => orders;
    expect([longForm([{ type: "form", fields: ["street", { heading: "Delivery" }, "town"] }], tableOf), longForm([{ type: "form", fields: ["name", "street", "town"] }], tableOf)]).toEqual([false, true]);
  });
});

describe("a form's required note", () => {
  it("starts a form with a required field", async () => {
    expect(/<p class="app-form__required"[^>]*>([^<]*)<\/p>/u.exec(await draw(["name", "street"]))?.[1]).toBe("* indicates required");
  });

  it("isn't there when no field is required", async () => {
    expect(await draw(["street", "town"])).not.toContain("indicates required");
  });
});
