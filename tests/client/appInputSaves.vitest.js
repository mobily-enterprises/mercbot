import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A box setting one stored value (AppSaveInput.vue, Material 3's text field): it shows the stored value (`value`) as the
// screen's data arrives and changes, but never over what the person is typing; it saves on Enter, or on leaving it
// changed, by running `onSave` with what was typed (the runtime's `typed`, which its steps read as input.value), and it
// keeps what was typed. A money box shows its cents in units. A save asked for while one runs waits for it, and an emptied
// number box goes back to the stored value. The screen's runtime is a stand-in keeping each run; `answer` is how each
// run ends (at once unless a test holds it).
const { default: AppSaveInput } = await import("../../src/components/apps/AppSaveInput.vue");
const LEFT = { type: "input", label: "Left", inputType: "number", suffix: "%", value: "=data.item.left", onSave: [{ update: { record: "=data.item", set: { left: "=input.value" } } }] };

function mount(node = LEFT, item = { left: 40, price: 1250 }, answer = async () => ({})) {
  const runs = [];
  const runtime = reactive({
    data: { item },
    evaluate: (setting) => (typeof setting === "string" && setting.startsWith("=data.item.") ? runtime.data.item?.[setting.slice(11)] : setting),
    run: async (path, input) => {
      runs.push([path, input.typed]);
      return answer(input);
    }
  });
  const part = bareMountChild(AppSaveInput, () => ({ node, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
  return { runs, runtime, box: part.state, unmount: part.unmount };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("a box saving one stored value", () => {
  it("shows the stored value", () => {
    expect(mount().box().text).toBe("40");
  });

  it("shows a money value in units", () => {
    expect(mount({ ...LEFT, inputType: "money", value: "=data.item.price" }).box().text).toBe("12.5");
  });

  it("shows the stored value once the screen's data arrives", async () => {
    const { box, runtime } = mount(LEFT, null);
    expect(box().text).toBe("");
    runtime.data.item = { left: 30 };
    await settle();
    expect(box().text).toBe("30");
  });

  it("never shows a newer stored value over what the person is typing", async () => {
    const { box, runtime } = mount();
    box().focus();
    box().typing("55");
    runtime.data.item = { left: 41 };
    await settle();
    expect(box().text).toBe("55");
  });

  it("saves on Enter what was typed, as the runtime's typed value", async () => {
    const { box, runs } = mount();
    box().typing("55");
    await box().save();
    expect(runs).toEqual([["content/0/onSave", "55"]]);
  });

  it("keeps what was typed once saved", async () => {
    const { box } = mount();
    box().typing("55");
    await box().save();
    expect(box().text).toBe("55");
  });

  it("saves on leaving it changed", async () => {
    const { box, runs } = mount();
    box().focus();
    box().typing("12");
    await box().leave();
    expect(runs).toEqual([["content/0/onSave", "12"]]);
  });

  it("saves nothing on leaving it unchanged", async () => {
    const { box, runs } = mount();
    box().focus();
    await box().leave();
    expect(runs).toEqual([]);
  });

  it("saves once when Enter is followed by leaving the box", async () => {
    const { box, runs } = mount();
    box().focus();
    box().typing("55");
    await box().save();
    await box().leave();
    expect(runs).toEqual([["content/0/onSave", "55"]]);
  });

  it("shows a newer stored value while the person is in the box without typing, and saves nothing on leaving it", async () => {
    const { box, runs, runtime } = mount();
    box().focus();
    runtime.data.item = { left: 41 };
    await settle();
    await box().leave();
    expect([runs, box().text]).toEqual([[], "41"]);
  });

  it("saves once when Enter is followed by the stored value as the server writes it, then leaving the box", async () => {
    const { box, runs, runtime } = mount({ ...LEFT, inputType: "money", value: "=data.item.price" }, { left: 40, price: 1000 });
    box().focus();
    box().typing("12.50");
    await box().save();
    runtime.data.item = { left: 40, price: 1250 };
    await settle();
    await box().leave();
    expect(runs).toEqual([["content/0/onSave", "12.50"]]);
  });

  it("saves nothing when what was typed is the stored number written another way", async () => {
    const { box, runs } = mount();
    box().focus();
    box().typing("040");
    await box().leave();
    expect(runs).toEqual([]);
  });

  it("saves what was typed while a save ran once that save ends, and keeps it in the box", async () => {
    let finish = null;
    const held = new Promise((resolve) => (finish = resolve));
    const { box, runs, runtime } = mount(LEFT, { left: 40 }, (input) => (input.typed === "55" ? held : {}));
    box().focus();
    box().typing("55");
    const first = box().save();
    box().typing("56");
    await box().leave();
    runtime.data.item = { left: 55 };
    await settle();
    finish({});
    await first;
    expect([runs, box().text]).toEqual([[["content/0/onSave", "55"], ["content/0/onSave", "56"]], "56"]);
  });

  it("goes back to the stored value when the person leaves an emptied number box, and saves nothing", async () => {
    const { box, runs } = mount();
    box().focus();
    box().typing("");
    await box().leave();
    expect([runs, box().text]).toEqual([[], "40"]);
  });

  it("saves nothing on Enter in an emptied number box", async () => {
    const { box, runs } = mount();
    box().focus();
    box().typing("");
    await box().save();
    expect(runs).toEqual([]);
  });

  it("is a number box with its unit and no leading icon", async () => {
    const runtime = { data: { item: { left: 40 } }, evaluate: (setting) => (setting === "=data.item.left" ? 40 : setting), run: async () => ({}) };
    const { drawn } = await renderedWithPresses(AppSaveInput, { node: LEFT, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
    const { props } = drawn.find((each) => each.name === "VTextField");
    expect([props.type, props.suffix, props.prependInnerIcon, props.modelValue]).toEqual(["number", "%", undefined, "40"]);
  });
});
