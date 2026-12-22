import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A list row's switch (Material 3's, at the row's end): a flip runs its `do` on the row, and the snackbar's Undo runs its
// `undo` on the same row, which the server reads again, so Undo flips back from what the row holds now. The gate is a
// stand-in holding one setting already turned on, and keeping what it was asked to change.
const settings = {
  id: "t_settings",
  key: "settings",
  label: "Settings",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    { id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false },
    { id: "f_on", key: "on", label: "On", type: "yesno", options: {}, obsolete: false }
  ]
};
const FLIP = [{ update: { record: "=row", set: { on: "=row.on != true" } } }];
const SCREEN = {
  data: { all: { from: "settings" } },
  content: [{ type: "list", rows: "=data.all", title: "=row.name", trailing: { switch: { checked: "=row.on", do: FLIP, undo: FLIP } }, empty: "No settings." }]
};

function runtimeOn() {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async () => ({ id: "1", f_name: "Reminders", f_on: true }),
    update: async (_ctx, _table, id, values) => changed.push([id, values])
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "home", name: "Home", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: SCREEN } }, tables: [settings] }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  return { changed, press: (path) => runtime.action({ options: {}, actor: { type: "person", id: "1", name: "Pat" } }, { slug: "home", version: "live", screen: "main", path, row: "1" }) };
}

test("a row's switch's Undo runs its undo steps on the row, flipping it back from what it holds", async () => {
  const { changed, press } = runtimeOn();
  await press("content/0/trailing/switch/undo");
  assert.deepEqual(changed, [["1", { on: false }]]);
});
