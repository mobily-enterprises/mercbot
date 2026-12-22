import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A screen's button with `confirm` (AppNode.vue, D-140) asks first in its own words (AppConfirm), the confirmation named
// by the button's label and in error as it puts a record away, and runs its steps only once confirmed; one without runs
// them at its press. The screen's runtime is a stand-in keeping each run.
const REMOVE = { type: "button", label: "Remove this item", confirm: "Remove it?", do: [{ markObsolete: { record: "=data.item" } }] };
const SAVE = { type: "button", label: "Save", do: [{ notify: "Saved" }] };
const click = { stopPropagation: () => {} };

async function draw(node) {
  const runs = [];
  const runtime = { busy: { value: false }, evaluate: (setting) => setting, run: (steps, input) => runs.push([steps, input]) };
  return { runs, ...(await renderedWithPresses(AppNode, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } })) };
}

describe("a screen's button that asks first", () => {
  it("asks in its own words, its confirmation named by its label, in error as it puts a record away", async () => {
    const { drawn } = await draw(REMOVE);
    const { props } = drawn.find((each) => each.name === "AppConfirm");
    expect({ title: props.title, confirmLabel: props.confirmLabel, danger: props.danger }).toEqual({ title: "Remove it?", confirmLabel: "Remove this item", danger: true });
  });

  it("pressed, it opens its question and runs nothing yet", async () => {
    const { drawn, setup, runs } = await draw(REMOVE);
    pressOf(drawn, "VBtn", "Remove this item")(click);
    expect([setup.confirming, runs]).toEqual([true, []]);
  });

  it("confirmed, it runs its steps once", async () => {
    const { drawn, runs } = await draw(REMOVE);
    pressOf(drawn, "VBtn", "Remove this item")(click);
    await pressOf(drawn, "AppConfirm", undefined, "onConfirm")();
    expect(runs).toEqual([["content/0/do", { row: null }]]);
  });
});

describe("a screen's button with no question", () => {
  it("runs its steps at its press", async () => {
    const { drawn, runs } = await draw(SAVE);
    await pressOf(drawn, "VBtn", "Save")(click);
    expect(runs).toEqual([["content/0/do", { row: null }]]);
  });
});
