import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { platformEntries } from "../../src/components/apps/appPanes.js";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// An app's two menus (D-167, docs/ui-style.md "Menus"), its bar's More and a list row's ⋮, as a screen reader and the
// keyboard meet them: each opener says it opens a menu, each menu is named by its opener and holds menu items, and the
// keys are a menu's. Vuetify's menus are drawn in place, open; the screen's runtime is a stand-in with two rows.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: AppMoreMenu } = await import("../../src/components/apps/AppMoreMenu.vue");
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

const ROWS = [{ id: "1", name: "Milk" }, { id: "2", name: "Bread" }];
const runtime = () => reactive({
  data: { all: ROWS },
  loading: new Set(),
  attention: {},
  lists: { all: { page: 1, sort: "", search: "", total: ROWS.length, capped: false } },
  dialogs: {},
  state: {},
  screen: { content: [], data: { all: { from: "items" } } },
  busy: { value: false },
  showsPictures: true,
  run: async () => ({ effects: [] }),
  browse: () => {},
  referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
  queryTable: () => null,
  rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
  evaluate: (setting, scope = {}) => {
    if (typeof setting !== "string" || !setting.startsWith("=")) return setting;
    const key = /^=row\.(\w+)$/u.exec(setting)?.[1];
    return key ? scope.values?.row?.[key] : setting.slice(1);
  }
});
const LIST = {
  type: "list",
  rows: "=data.all",
  title: "=row.name",
  trailing: { menu: [{ label: "Rename", icon: "edit", do: [{ notify: "Renamed" }] }, { label: "Remove", icon: "close", do: [{ notify: "Gone" }] }] }
};

/** An app's bar More, with its platform entries: its HTML and what it drew. */
const barMore = () => renderedWithPresses(AppMoreMenu, { groups: platformEntries({ settings: null }) });
/** An app's list of two rows, each with its ⋮: its HTML and what it drew. */
const list = () => renderedWithPresses(AppList, { node: LIST, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime() } });

describe("an app's bar More", () => {
  it("opens a menu named More of Ask the Builder, Point and ask and App details, each a menu item", async () => {
    expect(menusIn((await barMore()).html)).toEqual([
      { name: "More", opener: ["menu", "false"], items: [["menuitem", "Ask the Builder"], ["menuitem", "Point and ask"], ["menuitem", "App details"]] }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await barMore()).drawn, 3)).toEqual(menuKeys(3));
  });

  it("says an entry that can't be chosen is unavailable, a menu item the keys still reach", async () => {
    const groups = [[{ key: "export", title: "Export", disabled: true, select: () => {} }, { key: "print", title: "Print", select: () => {} }]];
    const { html } = await renderedWithPresses(AppMoreMenu, { groups });
    expect([menusIn(html)[0].items, /aria-disabled="true"[^>]*tabindex="-1"|tabindex="-1"[^>]*aria-disabled="true"/u.test(html)]).toEqual([
      [["menuitem", "Export", "aria-disabled=true"], ["menuitem", "Print"]],
      true
    ]);
  });
});

describe("a list row's ⋮ in an app", () => {
  it("opens a menu named by its button, More actions for the row, of the row's actions, each a menu item", async () => {
    expect(menusIn((await list()).html)).toEqual(["Milk", "Bread"].map((name) => (
      { name: `More actions for ${name}`, opener: ["menu", "false"], items: [["menuitem", "Rename"], ["menuitem", "Remove"]] }
    )));
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await list()).drawn, 2, 1)).toEqual(menuKeys(2));
  });
});
