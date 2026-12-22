import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A list row's ⋮ menu (AppList.vue): an item that puts a record away is drawn in error, and one with `confirm` asks
// first in its own words, a formula of the row, in Material 3's basic dialog (AppConfirm), running its steps on its row
// only once confirmed; an item without runs at its press. Vuetify's menus and dialogs are drawn in place, open; the
// screen's runtime is a stand-in keeping each run.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

const ROWS = [{ id: "1", name: "Milk" }];
const RENAME = { label: "Rename", icon: "edit", do: [{ notify: "Renamed" }] };
const REMOVE = { label: "Remove", icon: "close", confirm: "=\"Remove \" + row.name + \"?\"", do: [{ markObsolete: { record: "=row" } }] };
const LIST = { type: "list", rows: "=data.all", title: "=row.name", trailing: { menu: [RENAME, REMOVE] } };

function screenRuntime() {
  const runs = [];
  const runtime = reactive({
    data: { all: ROWS },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: ROWS.length, capped: false } },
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
    // The confirm's formula, as the screen works it out for the row.
    evaluate: (setting, scope = {}) => {
      if (setting === REMOVE.confirm) return `Remove ${scope.values.row.name}?`;
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  return { runs, runtime };
}
/** A menu's opener for a press that doesn't look where the focus goes (MercbotMenu.vue gives the ⋮ button). */
const nowhere = () => null;
const draw = (runtime, drive) => renderedWithPresses(AppList, { node: LIST, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime }, drive });
const question = (drawn) => {
  const { props } = drawn.find((each) => each.name === "AppConfirm");
  return { open: props.modelValue, title: props.title, confirmLabel: props.confirmLabel, danger: props.danger };
};

describe("a list row's menu", () => {
  it("draws an item that puts a record away in error, and the others as they are", async () => {
    const { drawn } = await draw(screenRuntime().runtime);
    expect(drawn.filter((each) => each.name === "VListItem" && each.attrs.role === "menuitem").map((each) => [each.props.title, each.props.baseColor ?? null])).toEqual([["Rename", null], ["Remove", "error"]]);
  });

  it("asks first in an item's own words, worked out for its row, in error, and runs nothing yet", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime, (setup) => setup.pressMenuItem(REMOVE, 1, ROWS[0], nowhere));
    expect([question(drawn), runs]).toEqual([{ open: true, title: "Remove Milk?", confirmLabel: "Remove", danger: true }, []]);
  });

  it("puts the focus on the row's ⋮ before it asks, so the question gives it back there", async () => {
    const focused = [];
    const drive = (setup) => {
      const opener = { focus: (options) => focused.push({ options, asking: setup.confirming }) };
      setup.pressMenuItem(REMOVE, 1, ROWS[0], () => opener);
    };
    await draw(screenRuntime().runtime, drive);
    expect(focused).toEqual([{ options: { preventScroll: true }, asking: false }]);
  });

  it("runs a confirmed item's steps on its row, once", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime, (setup) => setup.pressMenuItem(REMOVE, 1, ROWS[0], nowhere));
    await pressOf(drawn, "AppConfirm", undefined, "onConfirm")();
    expect(runs).toEqual([["content/0/trailing/menu/1/do", { row: "1" }]]);
  });

  it("runs an item without confirm at its press", async () => {
    const { runtime, runs } = screenRuntime();
    const { drawn } = await draw(runtime);
    await pressOf(drawn, "VListItem", "Rename")();
    expect(runs).toEqual([["content/0/trailing/menu/0/do", { row: "1" }]]);
  });
});
