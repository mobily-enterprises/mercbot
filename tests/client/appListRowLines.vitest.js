import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import { lineCount } from "../../src/components/apps/appListItems.js";
import { rendered } from "./ssrRendered.js";

// A list row is the height of the lines it shows (Material 3's 56, 72 and 88): a row whose supporting words are empty
// shows its title alone, so it is a one-line row, whatever its neighbours' supporting words say.

const list = { type: "list", rows: "=data.all", title: "=row.name", supporting: "=row.note" };

function screenRuntime(rows) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [list], data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => scope.values?.row?.[/^=row\.(\w+)$/u.exec(String(setting))?.[1]]
  });
}
// Each row's line count, in order, from its item's Vuetify class.
const rowLines = (html) => [...html.matchAll(/v-list-item--(one|two|three)-line[^"]*app-list__item|app-list__item[^"]*v-list-item--(one|two|three)-line/gu)].map((found) => found[1] || found[2]);

describe("a list row's lines", () => {
  it("are one when the row's supporting words are empty", () => {
    expect(lineCount(list, false, false)).toBe("one");
  });

  it("are two when the row's supporting words say something", () => {
    expect(lineCount(list, false, true)).toBe("two");
  });

  it("follow each row's own supporting words in a drawn list", async () => {
    const rows = [{ id: "1", name: "Milk", note: "Semi-skimmed" }, { id: "2", name: "Bread", note: "" }];
    const { html } = await rendered(AppList, { node: list, path: "content/0" }, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: screenRuntime(rows) } });
    expect(rowLines(html)).toEqual(["two", "one"]);
  });
});
