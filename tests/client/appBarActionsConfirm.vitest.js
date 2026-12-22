import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppBarActions from "../../src/components/apps/AppBarActions.vue";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A screen's bar actions (AppBarActions.vue, D-170): one with `confirm` asks first in its own words, in error when it
// puts a record away, and runs its steps only once confirmed; one without runs at once; and nothing runs while the
// screen's steps are still running. The screen's runtime is a stand-in keeping each run.
const PART = {
  path: "actions",
  node: {
    type: "actions",
    content: [
      { type: "button", label: "Share", icon: "add", do: [{ notify: "Shared" }] },
      { type: "button", label: "Archive", confirm: "Archive it?", do: [{ notify: "Archived" }] },
      { type: "button", label: "Remove this item", confirm: "Remove it?", do: [{ markObsolete: { record: "=data.item" } }] }
    ]
  }
};

function screenRuntime(busy = false) {
  const runs = [];
  return { runs, runtime: { busy: { value: busy }, evaluate: (setting) => setting, run: (steps) => runs.push(steps) } };
}
const draw = (runtime, drive) => renderedWithPresses(AppBarActions, { part: PART }, { provide: { [APP_SCREEN_KEY]: runtime }, drive });
/** The overflow menu's opener, for a pick that doesn't look where the focus goes (MercbotMenu.vue gives the ⋮ button). */
const nowhere = { opener: () => null };
const entry = (setup, title) => setup.menu[0].find((each) => each.title === title);
const question = (drawn) => {
  const { props } = drawn.find((each) => each.name === "AppConfirm");
  return { open: props.modelValue, title: props.title, confirmLabel: props.confirmLabel, danger: props.danger };
};

describe("a screen's bar action that asks first", () => {
  it("a destructive one asks in its own words, in error, and runs nothing yet", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime, (setup) => entry(setup, "Remove this item").select(nowhere));
    expect([question(drawn), runs]).toEqual([{ open: true, title: "Remove it?", confirmLabel: "Remove this item", danger: true }, []]);
  });

  it("one that puts nothing away asks in its own words, not in error", async () => {
    const { runtime } = screenRuntime();
    const { drawn } = await draw(runtime, (setup) => entry(setup, "Archive").select(nowhere));
    expect(question(drawn)).toEqual({ open: true, title: "Archive it?", confirmLabel: "Archive", danger: false });
  });

  it("puts the focus on the bar's ⋮ before it asks, so the question gives it back there", async () => {
    const focused = [];
    const drive = (setup) => {
      const opener = { focus: (options) => focused.push({ options, asking: setup.confirming }) };
      entry(setup, "Remove this item").select({ opener: () => opener });
    };
    await draw(screenRuntime().runtime, drive);
    expect(focused).toEqual([{ options: { preventScroll: true }, asking: false }]);
  });

  it("confirming runs its steps, once", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime, (setup) => entry(setup, "Remove this item").select(nowhere));
    pressOf(drawn, "AppConfirm", undefined, "onConfirm")();
    expect(runs).toEqual(["actions/content/2/do"]);
  });
});

describe("a screen's bar action pressed", () => {
  it("one with no question runs its steps at once", async () => {
    const { runtime, runs } = screenRuntime();
    pressOf((await draw(runtime)).drawn, "VBtn", "Share")();
    expect(runs).toEqual(["actions/content/0/do"]);
  });

  it("runs nothing and asks nothing while the screen's steps are running", async () => {
    const { runtime, runs } = screenRuntime(true);
    const { drawn } = await draw(runtime, (setup) => entry(setup, "Remove this item").select(nowhere));
    pressOf(drawn, "VBtn", "Share")();
    expect([question(drawn).open, runs]).toEqual([false, []]);
  });
});
