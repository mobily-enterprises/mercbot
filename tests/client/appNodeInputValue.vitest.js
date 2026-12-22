import { reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";

// A screen's input bound to a screen value (AppNode.vue, `bind: "state.<name>"`) keeps what the person typed there: a
// number box keeps a number, nothing (null) once cleared, and any other box keeps its words, "" once cleared, so a step
// reading the value never meets a number's words.
vi.mock("vuetify", () => ({ useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");

function typed(node, values) {
  const runtime = reactive({ state: {}, loading: new Set(), data: {}, lists: {}, screen: {}, referenced: () => null, evaluate: (setting) => setting });
  const part = bareMountChild(AppNode, () => ({ node, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
  const kept = values.map((value) => {
    part.state().inputValue = value;
    return runtime.state[String(node.bind).split(".")[1]];
  });
  part.unmount();
  return kept;
}

describe("a screen's bound input", () => {
  it("a number box keeps a number", () => {
    expect(typed({ type: "input", label: "Days", inputType: "number", bind: "state.days" }, ["7", "12"])).toEqual([7, 12]);
  });

  it("a number box cleared keeps nothing", () => {
    expect(typed({ type: "input", label: "Days", inputType: "number", bind: "state.days" }, ["", null])).toEqual([null, null]);
  });

  it("a words box keeps the words as typed", () => {
    expect(typed({ type: "input", label: "Note", bind: "state.note" }, ["7", " Milk "])).toEqual(["7", " Milk "]);
  });

  it("a words box cleared keeps empty words", () => {
    expect(typed({ type: "input", label: "Note", bind: "state.note" }, [null, undefined])).toEqual(["", ""]);
  });
});
