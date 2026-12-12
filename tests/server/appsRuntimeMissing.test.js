import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// What a screen asks for that isn't there (D-35): a query the screen hasn't got, a form editing a record no query of the
// screen reads, and a button changing a record its query didn't find. Each is refused with its own code and words.
const items = {
  id: "t_items",
  key: "items",
  label: "Items",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [{ id: "f_name", key: "name", label: "Name", type: "text", options: {}, obsolete: false }]
};
/** The runtime of the app "Shop", whose one screen is `screen`; its gate runs a transaction's work and keeps what it changed. */
function runtimeFor(screen) {
  const changed = [];
  const gate = {
    withTransaction: async (_ctx, work) => work(null),
    get: async () => { throw Object.assign(new Error("No such record"), { statusCode: 404 }); },
    update: async (...args) => changed.push(["update", ...args.slice(1, 4)]),
    markObsolete: async (...args) => changed.push(["markObsolete", ...args.slice(1, 3)])
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "shop", name: "Shop", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "main", screens: { main: screen } }, tables: [items] }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  return { runtime, changed };
}
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
const press = (runtime, path, more = {}) => runtime.action(ctx, { slug: "shop", version: "live", screen: "main", path, ...more });

test("a query the screen hasn't got is refused as not part of it", async () => {
  const { runtime } = runtimeFor({ data: { open: { from: "items" } }, content: [] });
  await assert.rejects(runtime.query(ctx, { slug: "shop", version: "live", screen: "main", query: "closed" }), {
    statusCode: 404,
    code: "apps_query_not_found",
    message: "That query isn't part of this screen."
  });
});

test("an edit form whose record no query of the screen reads is refused as missing its record", async () => {
  const { runtime, changed } = runtimeFor({
    data: {},
    content: [{ type: "form", record: "=data.item", fields: ["name"], buttons: [{ type: "button", label: "Save", do: [{ update: { record: "=data.item", set: "=form.values" } }] }] }]
  });
  await assert.rejects(press(runtime, "content/0/buttons/0/do", { values: { name: "Box" } }), {
    statusCode: 404,
    code: "apps_form_record_missing",
    message: "This form's record is missing."
  });
  assert.deepEqual(changed, []);
});

test("a button changing a record its query didn't find is refused as missing its record, and changes nothing", async () => {
  const { runtime, changed } = runtimeFor({
    data: { item: { record: "items", id: '=""' } },
    content: [{ type: "button", label: "Done", do: [{ update: { record: "=data.item", set: { name: "Done" } } }] }]
  });
  await assert.rejects(press(runtime, "content/0/do"), { statusCode: 404, code: "apps_button_record_missing", message: "This button's record is missing." });
  assert.deepEqual(changed, []);
});

test("a button putting away a record its query didn't find is refused as missing its record", async () => {
  const { runtime, changed } = runtimeFor({
    data: { item: { record: "items", id: '=""' } },
    content: [{ type: "button", label: "Put away", do: [{ markObsolete: { record: "=data.item" } }] }]
  });
  await assert.rejects(press(runtime, "content/0/do"), { statusCode: 404, code: "apps_button_record_missing", message: "This button's record is missing." });
  assert.deepEqual(changed, []);
});
