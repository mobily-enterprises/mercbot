import { reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { bareMountChild } from "./bareMount.js";
import { createScreenRuntime } from "../../src/components/apps/appRuntime.js";

// A screen's number box bound to a screen value (AppNode.vue, `bind: "state.<name>"`) cleared leaves the value empty
// (null), never 0: an emptied box means "no number", and a 0 the person never typed would be stored as if they had. The
// screen's formulas then read the value as the server does, as where the screen starts (its default).
vi.mock("vuetify", () => ({ useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
const { default: AppNode } = await import("../../src/components/apps/AppNode.vue");

function typed(values) {
  const runtime = reactive({ state: { days: 7 }, loading: new Set(), data: {}, lists: {}, screen: {}, referenced: () => null, evaluate: (setting) => setting });
  const part = bareMountChild(AppNode, () => ({ node: { type: "input", label: "Days", inputType: "number", bind: "state.days" }, path: "content/0" }), { [APP_SCREEN_KEY]: runtime });
  const kept = values.map((value) => {
    part.state().inputValue = value;
    return runtime.state.days;
  });
  part.unmount();
  return kept;
}

describe("a screen's number box cleared", () => {
  it("leaves the value empty, whether the box clears to empty words or to null", () => {
    expect(typed(["", null])).toEqual([null, null]);
  });

  it("still keeps 0 when 0 is typed", () => {
    expect(typed(["0"])).toEqual([0]);
  });
});

describe("a screen's formulas once its number box is cleared", () => {
  it("read the value as where the screen starts, as the server does", () => {
    const screen = { state: { days: { type: "double", default: 7 } }, content: [] };
    const runtime = createScreenRuntime({ slug: "trips", version: "live", tables: [], screen, screenKey: "main", params: {}, onEffects: () => {}, onError: () => {}, api: { query: async () => ({ records: [] }) } });
    runtime.state.days = null;
    expect(runtime.evaluate("=state.days > 3.0")).toBe(true);
  });
});
