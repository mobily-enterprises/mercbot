import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A list row's ⋮ menu (AppList.vue) shows each item on the rows its showIf keeps, as a records piece's moves are drawn
// (D-334): a row whose value may move on offers those moves, and a row with none to offer has no ⋮ at all. Vuetify's
// menus are drawn in place, open; the screen's runtime is a stand-in working out each showIf for its row.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

const TO_DOING = { label: "Move to Doing", icon: "flag", do: [{ update: { record: "=row", set: { stage: "Doing" } } }], showIf: '=row.stage in ["New"]' };
const TO_DONE = { label: "Move to Done", icon: "flag", do: [{ update: { record: "=row", set: { stage: "Done" } } }], showIf: '=row.stage in ["Doing"]' };
const LIST = { type: "list", rows: "=data.all", title: "=row.name", trailing: { menu: [TO_DOING, TO_DONE] } };

function screenRuntime(rows) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "jobs" } } },
    busy: { value: false },
    showsPictures: true,
    run: async () => ({ effects: [] }),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    // Each move's showIf, as the screen works it out for the row.
    evaluate: (setting, scope = {}) => {
      const stage = scope.values?.row?.stage;
      if (setting === TO_DOING.showIf) return stage === "New";
      if (setting === TO_DONE.showIf) return stage === "Doing";
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
}
const draw = (rows) => renderedWithPresses(AppList, { node: LIST, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: screenRuntime(rows) } });
const menuItems = (drawn) => drawn.filter((each) => each.name === "VListItem" && each.attrs.role === "menuitem").map((each) => each.props.title);

describe("a list row's menu items with showIf", () => {
  it("shows a row only the items its showIf keeps", async () => {
    const { drawn } = await draw([{ id: "1", name: "Fix the tap", stage: "New" }]);
    expect(menuItems(drawn)).toEqual(["Move to Doing"]);
  });

  it("draws no ⋮ on a row none of whose items show", async () => {
    const { drawn } = await draw([{ id: "1", name: "Fix the tap", stage: "Done" }]);
    expect(drawn.filter((each) => each.name === "MercbotMenu").length).toBe(0);
  });
});
