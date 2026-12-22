import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A saving number box with a `step` (AppSaveInput.vue): Material 3's − and + at its two ends, each tap saving the value
// plus or minus the step at once, through the box's own save, so a refusal is said under it and a tap while a save runs
// waits for it, then saves what the box holds by then. A money box steps in units. The screen's runtime is a stand-in
// keeping each run; `answer` is how each run ends (at once unless a test holds it).
const { default: AppSaveInput } = await import("../../src/components/apps/AppSaveInput.vue");
const LEFT = { type: "input", label: "Left", inputType: "number", suffix: "%", step: 10, value: "=data.item.left", onSave: [{ update: { record: "=data.item", set: { left: "=input.value" } } }] };

function mount(node = LEFT, item = { left: 40, price: 1250, share: 0.2 }, answer = async () => ({})) {
  const runs = [];
  const runtime = reactive({
    data: { item },
    evaluate: (setting) => (typeof setting === "string" && setting.startsWith("=data.item.") ? runtime.data.item?.[setting.slice(11)] : setting),
    run: async (path, input) => {
      runs.push([path, input.typed]);
      return answer(input);
    }
  });
  return { runs, box: bareMountChild(AppSaveInput, () => ({ node, path: "content/0" }), { [APP_SCREEN_KEY]: runtime }).state };
}

describe("a saving number box with a step", () => {
  it("saves the value plus the step on a tap of +, and shows it", async () => {
    const { box, runs } = mount();
    await box().bump(1);
    expect([runs, box().text]).toEqual([[["content/0/onSave", "50"]], "50"]);
  });

  it("saves the value minus the step on a tap of −", async () => {
    const { box, runs } = mount();
    await box().bump(-1);
    expect(runs).toEqual([["content/0/onSave", "30"]]);
  });

  it("saves what the box holds once a save running meanwhile ends, after taps during it", async () => {
    let finish = null;
    const held = () => (finish ? Promise.resolve({}) : new Promise((resolve) => (finish = resolve)));
    const { box, runs } = mount(LEFT, undefined, held);
    const first = box().bump(1);
    box().bump(1);
    box().bump(1);
    finish({});
    await first;
    expect([runs.map(([, typed]) => typed), box().text]).toEqual([["50", "70"], "70"]);
  });

  it("steps a money box in units", async () => {
    const { box, runs } = mount({ ...LEFT, label: "Price", inputType: "money", suffix: undefined, step: 1, value: "=data.item.price" });
    await box().bump(1);
    expect(runs).toEqual([["content/0/onSave", "13.5"]]);
  });

  it("steps by a fraction without a float's tail", async () => {
    const { box, runs } = mount({ ...LEFT, label: "Share", step: 0.1, value: "=data.item.share" });
    await box().bump(1);
    expect(runs).toEqual([["content/0/onSave", "0.3"]]);
  });

  it("draws − and + named by the box's label, each saving at once", async () => {
    const runs = [];
    const runtime = { data: { item: { left: 40 } }, evaluate: (setting) => (setting === "=data.item.left" ? 40 : setting), run: async (path, input) => runs.push([path, input.typed]) };
    const { drawn } = await renderedWithPresses(AppSaveInput, { node: LEFT, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
    await pressOf(drawn, "VBtn", "Increase Left")();
    expect([drawn.filter((each) => each.name === "VBtn").map((each) => [each.props.icon, each.attrs["aria-label"]]), runs]).toEqual([
      [["$minus", "Decrease Left"], ["$plus", "Increase Left"]],
      [["content/0/onSave", "50"]]
    ]);
  });

  it("draws no − and + without a step", async () => {
    const runtime = { data: { item: { left: 40 } }, evaluate: (setting) => (setting === "=data.item.left" ? 40 : setting), run: async () => ({}) };
    const { drawn } = await renderedWithPresses(AppSaveInput, { node: { ...LEFT, step: undefined }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
    expect(drawn.filter((each) => each.name === "VBtn")).toEqual([]);
  });
});
