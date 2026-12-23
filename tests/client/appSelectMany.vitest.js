import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { SELECTED_MOST } from "@local/apps/shared";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Select many (AppList.vue, useSelectMany.js, D-334): a list whose node has `select` offers Select; picking rows ticks
// their checkboxes and shows the selection bar ("2 selected", the actions), and an action runs its steps once with the
// ids of the rows picked, asking first when it has `confirm`, and offering Undo with them when it has `undo`. A list
// without select draws no Select. Vuetify's dialogs are drawn in place; the screen's runtime is a stand-in keeping each run.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

const ROWS = [{ id: "1", title: "Milk" }, { id: "2", title: "Eggs" }, { id: "3", title: "Bread" }];
const APPROVE = { label: "Approve", icon: "done", do: [{ notify: "Approved" }], undo: [{ notify: "Back" }] };
const REMOVE = { label: "Remove", icon: "close", confirm: "=\"Remove \" + string(size(rows)) + \"?\"", do: [{ markObsolete: { record: "=rows" } }] };
const LIST = { type: "list", rows: "=data.all", title: "=row.title", empty: "Nothing.", select: { actions: [APPROVE, REMOVE] } };

function screenRuntime(rows = ROWS) {
  const runs = [];
  const runtime = reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: async (steps, input) => {
      runs.push([steps, input]);
      return { effects: [] };
    },
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    // The confirm's formula, as the screen works it out for the rows picked.
    evaluate: (setting, scope = {}) => {
      if (setting === REMOVE.confirm) return `Remove ${scope.values.rows.length}?`;
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  return { runs, runtime };
}
const draw = (runtime, drive, node = LIST) => renderedWithPresses(AppList, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, drive });
/** Picks the first two rows, as two taps on their checkboxes. */
const pickTwo = (setup) => {
  setup.startSelecting();
  setup.togglePicked(ROWS[0]);
  setup.togglePicked(ROWS[1]);
};
const named = (drawn, name) => drawn.filter((each) => each.name === name);
/** The buttons the list draws itself: not its question's (drawn in place, closed: Cancel, and its label while it asks nothing). */
const ownButtons = (drawn) => named(drawn, "VBtn").filter((each) => each.words !== "Cancel" && (each.words || each.attrs["aria-label"]));

describe("a list's select many", () => {
  it("offers Select, and draws no checkboxes until selecting", async () => {
    const { drawn } = await draw(screenRuntime().runtime);
    expect([ownButtons(drawn).map((each) => each.words), named(drawn, "VCheckboxBtn").length]).toEqual([["Select"], 0]);
  });

  it("draws no Select on a list without select", async () => {
    const { select: _select, ...plain } = LIST;
    const { drawn } = await draw(screenRuntime().runtime, undefined, plain);
    expect(ownButtons(drawn).map((each) => each.words)).toEqual([]);
  });

  it("ticks the rows picked and shows the bar with how many and its actions", async () => {
    const { drawn, text } = await draw(screenRuntime().runtime, pickTwo);
    expect(named(drawn, "VCheckboxBtn").map((each) => [each.attrs["aria-label"], each.props.modelValue])).toEqual([["Select Milk", true], ["Select Eggs", true], ["Select Bread", false]]);
    expect(text).toContain("2 selected");
    expect(ownButtons(drawn).map((each) => each.attrs["aria-label"] ?? each.words)).toEqual(["Stop selecting", "Select all", "Approve", "Remove"]);
  });

  it("runs an action once with the ids of the rows picked, and offers Undo with the same rows", async () => {
    const { runtime, runs } = screenRuntime();
    const { setup } = await draw(runtime, async (state) => {
      pickTwo(state);
      await state.pressSelected(state.selectActions[0], () => null);
      state.undoSelected();
    });
    expect(runs).toEqual([
      ["content/0/select/actions/0/do", { rows: ["1", "2"], saysItself: true }],
      ["content/0/select/actions/0/undo", { rows: ["1", "2"] }]
    ]);
    expect(setup.selecting).toBe(false);
  });

  it("asks first in the action's own words, worked out for the rows picked, and runs only once confirmed", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime, async (state) => {
      pickTwo(state);
      await state.pressSelected(state.selectActions[1], () => null);
    });
    const question = named(drawn, "AppConfirm").find((each) => each.props.modelValue);
    expect([question.props.title, question.props.confirmLabel, question.props.danger, runs]).toEqual(["Remove 2?", "Remove", true, []]);
    await pressOf(drawn, "AppConfirm", undefined, "onConfirm")();
    expect(runs).toEqual([["content/0/select/actions/1/do", { rows: ["1", "2"], saysItself: false }]]);
  });

  // One more row than an action takes, each its own id.
  const MANY = Array.from({ length: SELECTED_MOST + 1 }, (_, at) => ({ id: String(at + 1), title: `Item ${at + 1}` }));
  const FIRST_MOST = MANY.slice(0, SELECTED_MOST).map((row) => row.id);

  it("Select all picks the rows shown up to the most an action takes, and the action runs with exactly those", async () => {
    const { runtime, runs } = screenRuntime(MANY);
    await draw(runtime, async (state) => {
      state.startSelecting();
      state.pickAll();
      await state.pressSelected(state.selectActions[0], () => null);
    });
    expect(runs[0]).toEqual(["content/0/select/actions/0/do", { rows: FIRST_MOST, saysItself: true }]);
  });

  it("picks no row past the most an action takes", async () => {
    const { runtime, runs } = screenRuntime(MANY);
    await draw(runtime, async (state) => {
      state.startSelecting();
      for (const row of MANY) state.togglePicked(row);
      await state.pressSelected(state.selectActions[0], () => null);
    });
    expect(runs[0]).toEqual(["content/0/select/actions/0/do", { rows: FIRST_MOST, saysItself: true }]);
  });

  it("Select all pressed again picks none", async () => {
    const { setup } = await draw(screenRuntime().runtime, (state) => {
      state.startSelecting();
      state.pickAll();
      state.pickAll();
    });
    expect([setup.selecting, setup.pickedCount]).toEqual([true, 0]);
  });

  it("acts only on the picked rows the list still shows", async () => {
    const { runtime, runs } = screenRuntime();
    await draw(runtime, async (state) => {
      pickTwo(state);
      runtime.data.all = [ROWS[1], ROWS[2]];
      await state.pressSelected(state.selectActions[0], () => null);
    });
    expect(runs[0]).toEqual(["content/0/select/actions/0/do", { rows: ["2"], saysItself: true }]);
  });
});
