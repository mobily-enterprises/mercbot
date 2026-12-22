import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppBarActions from "../../src/components/apps/AppBarActions.vue";
import { renderedWithPresses } from "./ssrPresses.js";

// A record page's action in the bar with its own `undo` (AppBarActions.vue, D-334): after its steps ran, the snackbar
// says what they said and offers Undo, which runs its Undo steps; one without an undo leaves its words to the frame.
// The screen's runtime is a stand-in keeping each run and answering what the steps said.
const PART = {
  path: "content/2",
  node: {
    type: "actions",
    content: [
      { type: "button", label: "Watered", icon: "done", do: [{ notify: "Watered." }], undo: [{ notify: "Not watered." }] },
      { type: "button", label: "Share", icon: "add", do: [{ notify: "Shared." }] }
    ]
  }
};

function screenRuntime() {
  const runs = [];
  const run = async (path, options = {}) => {
    runs.push([path, options]);
    return { effects: [{ notify: path.endsWith("/0/do") ? "Watered." : "Shared." }] };
  };
  return { runs, runtime: { busy: { value: false }, evaluate: (setting) => setting, run } };
}
const draw = (runtime, drive) => renderedWithPresses(AppBarActions, { part: PART }, { provide: { [APP_SCREEN_KEY]: runtime }, drive });
const icon = (setup, label) => setup.actions.icons.find((button) => button.node.label === label);

describe("a record page's bar action with its own Undo", () => {
  it("runs its steps saying nothing itself, then offers Undo in the snackbar with what they said", async () => {
    const { runtime, runs } = screenRuntime();
    const { setup } = await draw(runtime, (state) => state.press(icon(state, "Watered")));
    expect([runs, setup.undo]).toEqual([[["content/2/content/0/do", { saysItself: true }]], { open: true, label: "Watered.", path: "content/2/content/0/undo" }]);
  });

  it("runs its Undo steps when Undo is pressed", async () => {
    const { runtime, runs } = screenRuntime();
    await draw(runtime, async (state) => {
      await state.press(icon(state, "Watered"));
      state.undoLast();
    });
    expect(runs.map(([path]) => path)).toEqual(["content/2/content/0/do", "content/2/content/0/undo"]);
  });

  it("an action without an undo offers no Undo, and leaves its words to the frame", async () => {
    const { runtime, runs } = screenRuntime();
    const { setup } = await draw(runtime, (state) => state.press(icon(state, "Share")));
    expect([runs, setup.undo.open]).toEqual([[["content/2/content/1/do", { saysItself: false }]], false]);
  });
});
