import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// Removing a record a person can bring back (D-232): the button's answer names the records it put away, so the app's
// snackbar offers Undo, which brings them back; a draft's practice copy names none (its records aren't the live ones).
const items = {
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [{ id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false }]
};
const screen = {
  data: { shown: { from: "items" } },
  content: [{ type: "table", rows: "=data.shown", columns: [{ label: "Name", value: "=row.name" }], rowActions: [{ type: "button", label: "Remove", do: [{ markObsolete: { record: "=row" } }, { notify: "Line removed." }] }] }]
};
function runtimeFor({ draft = false } = {}) {
  const removed = [];
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft }, definition: { home: "main", screens: { main: screen } }, tables: [items] }) },
    gate: {
      get: async () => ({ id: "5", f_name: "Milk" }),
      withTransaction: async (ctx, work) => work(null),
      markObsolete: async (ctx, tableId, id) => removed.push([tableId, id])
    },
    scripts: { functionsFor: async () => [] },
    practices: { of: async () => ({ changes: [], simulated: [] }) }
  });
  return { runtime, removed };
}
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };

test("a button that removes a live record names it in its answer, for the snackbar's Undo", async () => {
  const { runtime, removed } = runtimeFor();
  const result = await runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path: "content/0/rowActions/0/do", row: "5" });
  assert.deepEqual(removed, [["t_items", "5"]]);
  assert.deepEqual(result.removed, [{ table: "items", id: "5" }]);
  assert.deepEqual(result.effects, [{ notify: "Line removed." }]);
});

test("a draft's practice copy names no removed record, so its preview offers no Undo", async () => {
  const { runtime } = runtimeFor({ draft: true });
  const result = await runtime.action(ctx, { slug: "shop", version: "draft", screen: "main", path: "content/0/rowActions/0/do", row: "5" });
  assert.equal(result.removed, undefined);
  assert.deepEqual(result.effects, [{ notify: "Line removed." }]);
});
