import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppNode from "../../src/components/apps/AppNode.vue";
import { tickPlace, tickSnackbar } from "../../src/components/apps/appListItems.js";

// A snackbar renders what it holds, as it does once open (an overlay renders nothing on the server).
vi.mock("vuetify/components/VSnackbar", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VSnackbar: defineComponent({ name: "VSnackbar", inheritAttrs: false, setup: (_props, { slots, attrs }) => () => render("div", { class: ["v-snackbar", attrs.class] }, [slots.default?.(), slots.actions?.()]) }) };
});

// What every app's rows do by themselves (D-173, a cheap model's run, 30 Nov): a table row's buttons are named with the
// row's item, as a list's trailing buttons are, and a list's tick that can be taken back says so with Undo, as a swipe
// does.
const ROWS = [
  { id: "1", name: "Milk", qty: "2", done: false },
  { id: "2", name: "Bread", qty: "1", done: true },
  { id: "3", name: "Cheese", qty: "1", done: false }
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
// `after` works the rendered component's own state before it is drawn (a tick, as a tap does).
async function render(component, props, after = null, rows = ROWS) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.provide(APP_SCREEN_KEY, screenRuntime(rows));
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1280, clientHeight: 800 } }));
  if (after) {
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === component) await after(this.$.setupState);
      }
    });
  }
  return renderToString(app);
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const snackbarOf = (html) => /<div class="v-snackbar app-snackbar"[^>]*>[\s\S]*$/u.exec(html)?.[0] ?? "";
// The checkboxes rendered with the disabled attribute itself (the snackbar's Undo waits for its place, and is no tick).
const disabledOf = (html) => (html.match(/<input\b[^>]*\sdisabled(=""|(?=[\s/>]))[^>]*>/gu) || []);

describe("a table's row buttons", () => {
  it("are named with the row's item, its first column's words", async () => {
    const table = {
      type: "table",
      rows: "=data.all",
      columns: [{ label: "Item", value: "=row.name" }, { label: "How many", value: "=row.qty" }],
      rowActions: [{ type: "button", label: "Got it", icon: "done", do: [{ notify: "Got it" }] }]
    };
    const html = await render(AppNode, { node: table, path: "content/0" });
    expect([...html.matchAll(/<button\b[^>]*aria-label="(Got it[^"]*)"/gu)].map((match) => match[1])).toEqual(ROWS.map((row) => `Got it: ${row.name}`));
  });
});

describe("a table's cells", () => {
  it("write a script's whole-value day in the person's locale, and any other text as it is", async () => {
    const original = Date.prototype.toLocaleDateString;
    const spy = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (_default, options) {
      return original.call(this, "en-GB", options);
    });
    const table = { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }, { label: "Due", value: "=row.qty" }] };
    const html = await render(AppNode, { node: table, path: "content/0" }, null, [{ id: "1", name: "Milk", qty: "2026-12-03" }, { id: "2", name: "Bread", qty: "2 loaves" }]);
    spy.mockRestore();
    expect(text(html)).toContain("Milk 3 Dec 2026");
    expect(text(html)).toContain("Bread 2 loaves");
  });
});

describe("a list's checkbox tick", () => {
  const withUndo = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }], undo: [{ notify: "Not got" }] } } };
  const setsDone = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }, { notify: '=row.name + " bought"' }] } } };
  const runsAScript = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ runScript: { script: "buy", input: { id: "=row.id" } } }] } } };

  it("offers Undo when its steps can be undone: its own undo, or setting back the field it set", async () => {
    const ticked = (node) => render(AppList, { node, path: "content/0" }, (setup) => setup.tick(ROWS[0]));
    expect(text(snackbarOf(await ticked(withUndo)))).toContain("Undo");
    expect(text(snackbarOf(await ticked(setsDone)))).toContain("Undo");
    expect(snackbarOf(await ticked(runsAScript))).toBe("");
  });

  it("says what happened, with Undo unticking it, or nothing when it can't be taken back", () => {
    expect(tickSnackbar(withUndo, { effects: [{ notify: "Got it" }] }, "Milk")).toEqual({ label: "Got it", place: "leading/checkbox/undo" });
    expect(tickSnackbar(setsDone, { effects: [] }, "Milk")).toEqual({ label: "Ticked: Milk", place: "leading/checkbox/undo" });
    expect(tickSnackbar(setsDone, false, "Milk")).toBe(null);
    expect(tickSnackbar(runsAScript, { effects: [] }, "Milk")).toBe(null);
  });

  it("unticks by setting back the field its tick set, so a ticked box stays usable", async () => {
    expect(tickPlace(setsDone, true)).toBe("leading/checkbox/undo");
    expect(tickPlace(runsAScript, true)).toBe(null);
    expect(disabledOf(await render(AppList, { node: setsDone, path: "content/0" }))).toEqual([]);
    expect(disabledOf(await render(AppList, { node: runsAScript, path: "content/0" }))).toHaveLength(1);
  });
});
