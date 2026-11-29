import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppBarHeading from "../../src/components/apps/AppBarHeading.vue";
import { itemTap, lineCount, opensScreen, tickPlace } from "../../src/components/apps/appListItems.js";
import { MOVES, belowTop } from "../../src/components/apps/appNavigation.js";

// On the server Vuetify's overlays render nothing: a dialog here renders its content in place, as it does once open.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      props: { fullscreen: { type: Boolean, default: false } },
      setup: (props, { slots }) => () => render("div", { class: ["v-dialog", { "v-dialog--fullscreen": props.fullscreen }] }, slots.default?.())
    })
  };
});

// Screens that make sense (D-167): Material 3's list, a FAB, the full-screen dialog on a phone, and the app's bar
// below its top level.
const ROWS = [
  { id: "1", name: "Milk", aisle: "Dairy", qty: "2", done: false },
  { id: "2", name: "Bread", aisle: "Bakery", qty: "1", done: true },
  { id: "3", name: "Cheese", aisle: "Dairy", qty: "1", done: false }
];
/** A screen runtime as the parts read it: its rows, and formulas of the row read straight from the record. */
function screenRuntime(rows = ROWS) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      if (typeof setting !== "string" || !setting.startsWith("=")) return setting;
      const key = /^=row\.(\w+)$/u.exec(setting)?.[1];
      return key ? scope.values?.row?.[key] : setting.slice(1);
    }
  });
}
async function render(component, props, { runtime = screenRuntime(), width = 1280 } = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  return renderToString(app);
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const checklist = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }], undo: [{ notify: "Not got" }] } } };

describe("a list's items", () => {
  it("have one, two or three lines by what the list gives", async () => {
    expect([lineCount({ title: "=row.name" }), lineCount({ title: "=row.name", supporting: "=row.aisle" }), lineCount({ overline: "=row.aisle", title: "=row.name", supporting: "=row.qty" })])
      .toEqual(["one", "two", "three"]);
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", overline: "=row.aisle", title: "=row.name", supporting: "=row.qty" }, path: "content/0" });
    expect(html).toContain("v-list--three-line");
    expect(text(html)).toBe("Dairy Milk 2 Bakery Bread 1 Dairy Cheese 1");
  });

  it("put a checkbox's tick apart from the item's open: a tick runs the checkbox's steps, a tap on the item opens it", async () => {
    const both = { ...checklist, onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    expect(itemTap(both)).toBe("open");
    expect([tickPlace(both, false), tickPlace(both, true)]).toEqual(["leading/checkbox/do", "leading/checkbox/undo"]);
    // The checkbox is its own target, before the item's words, named for what it does.
    const html = await render(AppList, { node: both, path: "content/0" });
    expect(html.match(/class="app-list__checkbox"/gu)).toHaveLength(3);
    expect(html).toContain('aria-label="Tick Milk"');
    expect(html).toContain('aria-label="Untick Bread"');
    expect(html.indexOf("app-list__checkbox")).toBeLessThan(html.indexOf("app-list__title"));
  });

  it("in a checklist without an open, tick when tapped; a ticked box without undo steps stays ticked", () => {
    expect(itemTap(checklist)).toBe("tick");
    const once = { ...checklist, leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }] } } };
    expect(tickPlace(once, true)).toBe(null);
    expect(itemTap({ type: "list", rows: "=data.all", title: "=row.name" })).toBe(null);
  });

  it("end in a chevron when opening one goes to a screen, and not when it only runs a script", async () => {
    const opens = { type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    const runs = { ...opens, onOpen: [{ runScript: { script: "bought", input: { id: "=row.id" } } }] };
    expect([opensScreen(opens), opensScreen(runs)]).toEqual([true, false]);
    expect((await render(AppList, { node: opens, path: "content/0" })).match(/app-list__chevron/gu)).toHaveLength(3);
    expect(await render(AppList, { node: runs, path: "content/0" })).not.toContain("app-list__chevron");
  });

  it("sit under a heading for each value of groupBy, in the order of their first rows", async () => {
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", groupBy: "=row.aisle" }, path: "content/0" });
    expect(html.match(/v-list-subheader/gu).length).toBeGreaterThan(0);
    expect(text(html)).toBe("Dairy Milk Cheese Bakery Bread");
  });

  it("put the items whose groupBy field is empty last, under Other, never under a dash", async () => {
    const runtime = screenRuntime([{ id: "1", name: "Milk", aisle: "Dairy" }, { id: "2", name: "Oat milk", aisle: null }, { id: "3", name: "Cheese", aisle: "Dairy" }]);
    runtime.rowScope = (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [{ key: "aisle", type: "text" }] } });
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", groupBy: "=row.aisle" }, path: "content/0" }, { runtime });
    expect(text(html)).toBe("Dairy Milk Cheese Other Oat milk");
  });
});

describe("an empty list or table", () => {
  it("shows an icon and the part's own words, else Nothing here yet.", async () => {
    const own = await render(AppList, { node: { ...checklist, empty: "Nothing to buy." }, path: "content/0" }, { runtime: screenRuntime([]) });
    expect(own).toContain("app-empty");
    expect(own).toContain("v-icon");
    expect(text(own)).toBe("Nothing to buy.");
    const table = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }] }, path: "content/0" }, { runtime: screenRuntime([]) });
    expect(table).toContain("app-empty");
    expect(text(table)).toBe("Item Nothing here yet.");
  });
});

describe("a FAB", () => {
  it("is an extended FAB with its icon and words", async () => {
    const html = await render(AppNode, { node: { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] }, path: "content/1" });
    expect(html).toContain("app-fab");
    expect(html).toContain("v-fab");
    expect(html).toContain("v-btn--variant-elevated");
    expect(text(html)).toBe("Add an item");
  });
});

describe("a dialog holding a form", () => {
  const dialog = {
    type: "dialog",
    key: "add",
    title: "Add an item",
    content: [{ type: "form", table: "items", fields: [], buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ notify: "Added" }] }, { type: "button", label: "Later", do: [{ closeDialog: "add" }] }] }]
  };
  const runtime = () => Object.assign(screenRuntime(), { dialogs: { "dialog:add": true }, tableNamed: () => ({ key: "items", fields: [] }), forms: new Map(), filesOnNew: false, attachesFiles: false });

  it("fills a phone's screen, with Close, its title and the form's main action in a top bar", async () => {
    const html = await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width: 390 });
    expect(html).toContain("v-dialog--fullscreen");
    const bar = html.slice(html.indexOf("app-dialog__bar"), html.indexOf("</header>"));
    expect(bar).toContain('aria-label="Close"');
    expect(text(`<${bar}`)).toBe("Add an item Add");
    // The main action left the form's own row; the other button stays there.
    expect(text(html.slice(html.indexOf("</header>")))).toBe("Later");
  });

  it("stays an ordinary dialog on a wider screen, the form keeping its buttons", async () => {
    const html = await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width: 1280 });
    expect(html).not.toContain("v-dialog--fullscreen");
    expect(html).not.toContain("app-dialog__bar");
    expect(text(html)).toBe("Add an item Add Later");
  });
});

describe("an app's bar below its top level", () => {
  const definition = {
    home: "list",
    navigation: { items: [{ screen: "list" }, { screen: "items", settings: true }] },
    screens: { list: {}, items: {}, item: { params: { id: { type: "string" } }, parent: "items" }, note: {} }
  };

  it("is the shell's Up on any screen but the app's first and its navigation's, Settings ones too", () => {
    expect(["list", "items", "item", "note"].map((key) => belowTop(definition, key))).toEqual([false, false, true, true]);
  });

  it("has a button's go open a page of its own, and the app's navigation move in place", () => {
    expect(MOVES).toEqual({ go: "push", navigation: "replace" });
  });

  it("says the screen's title below the top level, and the app's name on it", async () => {
    const app = { name: "Shopping list", icon: "cart", color: "#1E86FC" };
    const below = await render(AppBarHeading, { app, title: "Apples" });
    expect(below).toContain('data-testid="app-screen-title"');
    expect(text(below)).toBe("Apples");
    const top = await render(AppBarHeading, { app, title: "" });
    expect(top).not.toContain("app-screen-title");
    expect(text(top)).toBe("Shopping list");
  });
});
