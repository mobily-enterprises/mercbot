import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A choice field in an app's form (AppForm.vue) that must be filled in and has two to four choices is Material 3's radio
// group, its label above it and every choice in sight. One that may be left empty keeps the select, which can be cleared
// (radios can't be unset), as does one with more choices than a glance takes in, and one required only by a formula, which
// would turn from one into the other as the person types. The screen's runtime is a stand-in, "=true" its one formula.
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: {}, errorText: (error, fallback) => error?.message || fallback }));
vi.mock("../../src/components/apps/AppNode.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordFileField.vue", () => ({ default: { render: () => null } }));
const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");

const choice = (key, label, choices, required) => ({ key, label, type: "choice", options: { choices, ...(required ? { required: true } : {}) } });
const orders = {
  id: "t1",
  key: "orders",
  label: "Orders",
  fields: [
    choice("size", "Size", ["Small", "Medium", "Large"], true),
    choice("drink", "Drink", ["Tea", "Coffee"], false),
    choice("day", "Day", ["Mon", "Tue", "Wed", "Thu", "Fri"], true)
  ]
};
const runtime = { data: {}, loading: new Set(), people: [], forms: new Map(), referenced: () => null, queryTable: () => orders, tableNamed: () => orders, evaluate: (setting) => (setting === "=true" ? true : setting) };

async function draw(fields) {
  return renderedWithPresses(AppForm, { node: { type: "form", table: "orders", fields }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
}
const named = (drawn, name) => drawn.filter((each) => each.name === name).map((each) => each.props.label);

describe("a required choice field with two to four choices", () => {
  it("is a radio group under its label, with every choice in sight", async () => {
    const { drawn } = await draw(["size"]);
    expect([named(drawn, "VRadioGroup"), named(drawn, "VRadio"), named(drawn, "VSelect")]).toEqual([["Size *"], ["Small", "Medium", "Large"], []]);
  });

  it("is a radio group when the form itself requires it", async () => {
    const { drawn } = await draw([{ field: "drink", required: true }]);
    expect(named(drawn, "VRadioGroup")).toEqual(["Drink *"]);
  });

  it("keeps the choice picked", async () => {
    const { drawn, setup } = await draw(["size"]);
    pressOf(drawn, "VRadioGroup", "Size *", "onUpdate:modelValue")("Medium");
    expect(setup.draft.size).toBe("Medium");
  });
});

describe("a choice field drawn as a select", () => {
  it("is a select when it may be left empty", async () => {
    const { drawn } = await draw(["drink"]);
    expect([named(drawn, "VRadioGroup"), named(drawn, "VSelect")]).toEqual([[], ["Drink"]]);
  });

  it("is a select when a formula requires it", async () => {
    const { drawn } = await draw([{ field: "drink", required: "=true" }]);
    expect([named(drawn, "VRadioGroup"), named(drawn, "VSelect")]).toEqual([[], ["Drink *"]]);
  });

  it("is a select when it has five choices or more", async () => {
    const { drawn } = await draw(["day"]);
    expect([named(drawn, "VRadioGroup"), named(drawn, "VSelect")]).toEqual([[], ["Day *"]]);
  });
});
