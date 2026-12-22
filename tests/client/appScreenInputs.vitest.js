import { reactive } from "vue";
import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { localDateTime } from "../../src/components/apps/fieldValues.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A box keeping a screen value of a form field's kind (AppStateInput.vue, D-334): a date box is the date field a form
// draws, a date and time box its datetime-local field, a yes/no box its checkbox and a choice box its select of the
// box's own options; each keeps what the person chose in the screen value it is bound to, of that value's kind ("" for
// a date or choice cleared, the moment for a date and time). The screen's runtime is a stand-in.
const { default: AppStateInput } = await import("../../src/components/apps/AppStateInput.vue");
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");
const SIZES = [{ value: "s", label: "Small" }, { value: "m", label: "Medium" }];

async function draw(node, state) {
  const runtime = reactive({ state, evaluate: (setting) => setting });
  return { runtime, ...(await renderedWithPresses(AppStateInput, { node: { type: "input", bind: "state.kept", ...node }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } })) };
}
const control = (drawn, name) => drawn.find((each) => each.name === name);

describe("a screen box of a field's kind", () => {
  it("a date box is a date field showing its screen value", async () => {
    const { drawn } = await draw({ label: "From", inputType: "date" }, { kept: "2026-12-01" });
    const field = control(drawn, "VTextField");
    expect([field.props.type, field.props.modelValue, field.props.label, field.props.variant]).toEqual(["date", "2026-12-01", "From", "outlined"]);
  });

  it("a date box keeps the date chosen, and nothing once cleared", async () => {
    const { drawn, runtime } = await draw({ label: "From", inputType: "date" }, { kept: "" });
    const change = pressOf(drawn, "VTextField", undefined, "onUpdate:modelValue");
    const kept = ["2026-12-24", null].map((value) => (change(value), runtime.state.kept));
    expect(kept).toEqual(["2026-12-24", ""]);
  });

  it("a date and time box shows its moment in the reader's zone and keeps the moment chosen", async () => {
    const { drawn, runtime } = await draw({ label: "Starts", inputType: "datetime" }, { kept: "2026-12-01T18:30:00.000Z" });
    const field = control(drawn, "VTextField");
    const shown = [field.props.type, field.props.modelValue];
    pressOf(drawn, "VTextField", undefined, "onUpdate:modelValue")("2026-12-02T09:15");
    expect([...shown, runtime.state.kept]).toEqual(["datetime-local", localDateTime("2026-12-01T18:30:00.000Z"), new Date("2026-12-02T09:15").toISOString()]);
  });

  it("a yes/no box is a checkbox keeping yes or no", async () => {
    const { drawn, runtime } = await draw({ label: "Urgent", inputType: "yesno" }, { kept: false });
    const box = control(drawn, "VCheckbox");
    const shown = [box.props.label, box.props.modelValue];
    pressOf(drawn, "VCheckbox", undefined, "onUpdate:modelValue")(true);
    expect([...shown, runtime.state.kept]).toEqual(["Urgent", false, true]);
  });

  it("a choice box is a select of its options keeping the chosen option's value", async () => {
    const { drawn, runtime } = await draw({ label: "Size", inputType: "choice", options: SIZES }, { kept: "s" });
    const select = control(drawn, "VSelect");
    const shown = [select.props.items, select.props.itemTitle, select.props.itemValue, select.props.modelValue];
    pressOf(drawn, "VSelect", undefined, "onUpdate:modelValue")("m");
    expect([...shown, runtime.state.kept]).toEqual([SIZES, "label", "value", "s", "m"]);
  });

  it("a choice box cleared keeps nothing chosen", async () => {
    const { drawn, runtime } = await draw({ label: "Size", inputType: "choice", options: SIZES }, { kept: "s" });
    pressOf(drawn, "VSelect", undefined, "onUpdate:modelValue")(null);
    expect(runtime.state.kept).toBe("");
  });

  it("a screen draws a date, yes/no or choice box as one, and a text box as the text field it was", async () => {
    const drawnAs = async (inputType) => {
      const runtime = reactive({ state: { kept: "" }, evaluate: (setting) => setting });
      const { drawn } = await renderedWithPresses(AppNode, { node: { type: "input", label: "Kept", bind: "state.kept", inputType, options: SIZES }, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
      return drawn.some((each) => each.name === "AppStateInput");
    };
    expect(await Promise.all(["date", "datetime", "yesno", "choice", "text", undefined].map(drawnAs))).toEqual([true, true, true, true, false, false]);
  });
});
