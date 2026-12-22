import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";
import { bareMountChild } from "./bareMount.js";

// A value a quick add (AppQuickAdd.vue) or a box saving one stored value (AppSaveInput.vue) sent and the server refused:
// the box says why under it, in the server's words, and keeps what was typed, so the person corrects it there. Typing
// again takes the words away. The runtime hands such a box the refusal (`refused`) in place of the screen's snackbar.
// The screen's runtime is a stand-in refusing every run; the runtime's own test answers through a stand-in server.
const { default: AppQuickAdd } = await import("../../src/components/apps/AppQuickAdd.vue");
const { default: AppSaveInput } = await import("../../src/components/apps/AppSaveInput.vue");
const REFUSAL = "Type a number.";
const QUICK = { type: "input", label: "Add an item", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }] };
const SAVING = { type: "input", label: "Left", inputType: "number", value: "=data.item.left", onSave: [{ update: { record: "=data.item", set: { left: "=input.value" } } }] };

function mount(component, node) {
  const runtime = reactive({
    state: {},
    data: { item: { left: 40 } },
    referenced: () => null,
    evaluate: (setting) => (setting === "=data.item.left" ? 40 : setting),
    run: async (_path, { refused }) => {
      refused(REFUSAL);
      return false;
    }
  });
  return bareMountChild(component, () => ({ node, path: "content/0" }), { [APP_SCREEN_KEY]: runtime }).state;
}

describe("a quick add whose value is refused", () => {
  it("says why under the box and keeps what was typed", async () => {
    const box = mount(AppQuickAdd, QUICK);
    box().typing("Milk");
    await box().add();
    expect([box().problem, box().text]).toEqual([REFUSAL, "Milk"]);
  });

  it("takes the words away once the person types again", async () => {
    const box = mount(AppQuickAdd, QUICK);
    box().typing("Milk");
    await box().add();
    box().typing("Milk 2");
    expect(box().problem).toBe("");
  });
});

describe("a saving box whose value is refused", () => {
  it("says why under the box and keeps what was typed", async () => {
    const box = mount(AppSaveInput, SAVING);
    box().typing("abc");
    await box().save();
    expect([box().problem, box().text]).toEqual([REFUSAL, "abc"]);
  });

  it("takes the words away once the person types again", async () => {
    const box = mount(AppSaveInput, SAVING);
    box().typing("abc");
    await box().save();
    box().typing("12");
    expect(box().problem).toBe("");
  });
});

describe("a screen's run told to hand back its refusal", () => {
  it("gives the box the server's words and leaves the screen's snackbar quiet", async () => {
    const errors = [];
    const said = [];
    const runtime = createScreenRuntime({
      slug: "shop", version: "live", tables: [], screen: { content: [] }, screenKey: "main", params: {}, onEffects: () => {}, onError: (error) => errors.push(error),
      api: { action: async () => { throw Object.assign(new Error(REFUSAL), { status: 400, code: "apps_input_not_number" }); } }
    });
    const result = await runtime.run("content/0/onSave", { typed: "abc", refused: (words) => said.push(words) });
    expect([result, said, errors]).toEqual([false, [REFUSAL], []]);
  });
});
