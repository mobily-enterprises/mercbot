import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// An app's tests and a draft's tryout press a button as the screen shows it (D-175, `asShown`): a row's button its showIf
// hides on that row isn't there to press, as trial.js refuses a screen's own hidden button. The gate is a stand-in
// holding two items, one Open and one Done, and keeping what it was asked to change.
const items = {
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    { id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f_status", key: "status", label: "Status", type: "choice", options: { choices: ["Open", "Done"] }, obsolete: false }
  ]
};
const STORED = { 1: { id: "1", f_name: "Milk", f_status: "Open" }, 2: { id: "2", f_name: "Eggs", f_status: "Done" } };
const SCREEN = {
  data: { items: { from: "items" } },
  content: [{
    type: "table",
    rows: "=data.items",
    columns: ["name", "status"],
    rowActions: [{ type: "button", label: "Mark done", showIf: '=row.status == "Open"', do: [{ update: { record: "=row", set: { status: "Done" } } }] }]
  }]
};

function runtimeOn() {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async (_ctx, _table, id) => STORED[id],
    update: async (_ctx, _table, id, values) => changed.push([id, values])
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: SCREEN } }, tables: [items] }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  return { changed, press: (row, more = {}) => runtime.action({ options: {}, actor: { type: "person", id: "1", name: "Pat" } }, { slug: "shop", version: "live", screen: "main", path: "content/0/rowActions/0/do", row, ...more }) };
}

test("pressing a row's button its showIf hides on that row, as the screen shows it, is refused and changes nothing", async () => {
  const { changed, press } = runtimeOn();
  await assert.rejects(press("2", { asShown: true }), {
    statusCode: 409,
    code: "apps_button_hidden",
    message: "\"Mark done\" isn't on the screen right now (its showIf hides it), so it can't be pressed."
  });
  assert.deepEqual(changed, []);
});

test("pressing a row's button its showIf shows on that row, as the screen shows it, runs its steps", async () => {
  const { changed, press } = runtimeOn();
  await press("1", { asShown: true });
  assert.deepEqual(changed, [["1", { status: "Done" }]]);
});
