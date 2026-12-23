import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { field } from "../support/appFields.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// Select many (D-334): a records piece's `select` gives its rows checkboxes in a selection mode, and each of its actions
// runs its steps once on the rows picked (`rows`, at most 200): an update of "=rows" changes each, worked out on each as
// `row`, and its Undo runs its own steps on the same rows. The server reads the picked ids again through the piece's own
// query, as the person, so an id the list doesn't show is refused and nothing changes; and it costs the same statements
// for 5 rows as for 200. Each test makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

const ORDERS = { key: "orders", fields: [{ key: "title", type: "text" }, { key: "status", type: "choice", choices: ["Pending", "Approved"] }, { key: "count", type: "number" }] };
const APPROVE = {
  label: "Approve",
  icon: "done",
  do: [{ update: { record: "=rows", set: { status: "Approved", count: "=row.count + 1.0" } } }, { notify: "=string(size(rows)) + \" approved.\"" }],
  undo: [{ update: { record: "=rows", set: { status: "Pending" } } }]
};
const REMOVE = { label: "Remove", icon: "close", confirm: "Remove the orders picked?", do: [{ markObsolete: { record: "=rows" } }, { notify: "Removed." }] };
/** The Pending orders, each a row that can be picked and approved or removed together. */
const PIECE = { type: "records", kind: "list", from: "orders", where: "=status == \"Pending\"", title: "=row.title", open: false, add: false, empty: "No orders waiting.", select: { actions: [APPROVE, REMOVE] } };
const DEFINITION = { home: "main", screens: { main: { content: [PIECE] } } };
// The piece's list is the screen's first part as it runs (library.js expandPieces).
const PRESS = "content/0/select/actions";

/** A new home whose first person is an owner, with Orders and the app published: a press on its live screen. */
async function homeWith(context) {
  const home = await appsHome(context, { shared, slug: "apps-select" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(actor);
  const { apps, gate, runtime, registry } = home.apps;
  const table = await registry.createTable(actor, ORDERS, home.options);
  const field = (key) => table.fields.find((entry) => entry.key === key).id;
  const app = await apps.createApp(actor, { name: "Orders" }, home.options);
  assert.deepEqual((await apps.saveDraft(actor, app.slug, DEFINITION, "", home.options)).errors, []);
  await apps.publish(actor, app.slug, {}, home.options);
  /** `count` orders titled from `name`, made in pages of a hundred. */
  const orders = async (count, name, status = "Pending") => {
    const made = [];
    for (let at = 0; at < count; at += 100) {
      const page = Array.from({ length: Math.min(100, count - at) }, (_, index) => ({ title: `${name} ${at + index}`, status, count: 0 }));
      made.push(...(await gate.createMany(ctx, "orders", page)));
    }
    return made;
  };
  const press = (place, rows, action = 0) => runtime.action(ctx, { slug: app.slug, version: "live", screen: "main", path: `${PRESS}/${action}/${place}`, rows: rows.map((order) => order.id) });
  const shown = async () => (await runtime.query(ctx, { slug: app.slug, version: "live", screen: "main", query: "orders_shown" })).records.map((order) => order.title);
  const valuesOf = (key) => async (list) => Promise.all(list.map(async (order) => (await gate.get(ctx, "orders", order.id))[field(key)]));
  return { home, registry, fieldId: field, orders, press, shown, statusOf: valuesOf("status"), countOf: valuesOf("count") };
}

/** A refusal as a person meets it: its status, code and the words they read. */
const refusal = async (work) => {
  const error = await work.then(() => null, (caught) => caught);
  assert.ok(error, "refused");
  return { status: error.statusCode, code: error.code, message: error.message };
};

test("an action on 3 of 5 rows changes those 3, each worked out on its own row, and says how many", async (context) => {
  const { orders, press, statusOf, countOf } = await homeWith(context);
  const all = await orders(5, "Order");
  const result = await press("do", all.slice(0, 3));
  assert.deepEqual(result.effects, [{ notify: "3 approved." }]);
  assert.deepEqual(await statusOf(all), ["Approved", "Approved", "Approved", "Pending", "Pending"]);
  assert.deepEqual(await countOf(all), [1, 1, 1, 0, 0]);
});

test("its Undo runs its own steps on the same rows", async (context) => {
  const { orders, press, statusOf } = await homeWith(context);
  const all = await orders(4, "Order");
  await press("do", all.slice(1, 3));
  await press("undo", all.slice(1, 3));
  assert.deepEqual(await statusOf(all), ["Pending", "Pending", "Pending", "Pending"]);
});

test("a markObsolete of the rows picked puts each away, and names them for the snackbar's Undo", async (context) => {
  const { orders, press, shown } = await homeWith(context);
  const all = await orders(3, "Order");
  const result = await press("do", all.slice(0, 2), 1);
  assert.deepEqual([result.effects, result.removed], [[{ notify: "Removed." }], all.slice(0, 2).map((order) => ({ table: "orders", id: String(order.id) }))]);
  assert.deepEqual(await shown(), ["Order 2"]);
});

test("a picked id the piece's query doesn't show is refused, and no row changes", async (context) => {
  const { orders, press, statusOf } = await homeWith(context);
  const waiting = await orders(2, "Waiting");
  const [approved] = await orders(1, "Done", "Approved");
  assert.deepEqual(await refusal(press("do", [...waiting, approved])), {
    status: 404,
    code: "apps_select_outside",
    message: "Some of the rows picked aren't in this list any more: pick them again."
  });
  assert.deepEqual(await statusOf([...waiting, approved]), ["Pending", "Pending", "Approved"]);
});

test("more than 200 rows picked at once are refused", async (context) => {
  const { press } = await homeWith(context);
  const ids = Array.from({ length: 201 }, (_, index) => ({ id: String(index + 1) }));
  assert.deepEqual(await refusal(press("do", ids)), { status: 400, code: "apps_select_too_many", message: "Pick at most 200 rows at a time." });
});

test("a press with no rows picked is refused, and no row changes", async (context) => {
  const { orders, press, statusOf } = await homeWith(context);
  const all = await orders(2, "Order");
  assert.deepEqual(await refusal(press("do", [])), { status: 400, code: "apps_select_none", message: "Pick at least one row first." });
  assert.deepEqual(await statusOf(all), ["Pending", "Pending"]);
});

test("a press on a list whose query uses a field since removed is refused as needing attention, and no row changes", async (context) => {
  const { home, registry, fieldId, orders, press, countOf } = await homeWith(context);
  const all = await orders(2, "Order");
  // The list's where reads status: retired underneath the registry, then announced as the registry announces its own.
  await home.knex("app_fields").where({ id: fieldId("status") }).update({ obsolete_at: home.knex.fn.now() });
  await registry.changed(home.options);
  assert.deepEqual(await refusal(press("do", all)), {
    status: 409,
    code: "apps_select_attention",
    message: "This list needs attention: it uses a field that has been removed. Ask the Builder to tidy it."
  });
  assert.deepEqual(await countOf(all), [0, 0]);
});

test("an action on 5 rows and on 200 sends the same statements", async (context) => {
  holdRegistryClock(context);
  const { orders, press, statusOf } = await homeWith(context);
  const few = await orders(5, "Few");
  const many = await orders(200, "Many");
  const knex = shared.knex;
  const statements = [await queriesDuring(knex, () => press("do", few)), await queriesDuring(knex, () => press("do", many))];
  // The rows picked are read in one read and changed in one write, however many they are.
  assert.deepEqual(statements, [15, 15], "statements for 5 rows and for 200");
  assert.deepEqual(new Set(await statusOf(many)), new Set(["Approved"]));
});

// The save check and storage, on Orders as the check reads a home's tables.
const TABLES = [{
  id: "t_orders",
  key: "orders",
  label: "Orders",
  obsolete: false,
  titleFieldId: "f_title",
  fields: [field("f_title", "title", "text"), field("f_status", "status", "choice", { choices: ["Pending", "Approved"] }), field("f_count", "count", "number")]
}];
const problems = (piece) => checkApp({ home: "main", screens: { main: { content: [piece] } } }, TABLES).map((error) => [error.path, error.message]);
const withAction = (action, extra = {}) => ({ ...PIECE, ...extra, select: { actions: [action] } });

test("a list piece's select is sound, its update of \"=rows\" working each row out as row", () => {
  assert.deepEqual(problems(PIECE), []);
});

test("a list piece without select, as saved before it, is sound", () => {
  const { select: _select, ...older } = PIECE;
  assert.deepEqual(problems(older), []);
});

test("a select action's steps can't name one row", () => {
  assert.deepEqual(problems(withAction({ ...APPROVE, do: [{ notify: "=row.title" }] })), [
    ["screens.main.content[0].select.actions[0].do[0].notify", "Unknown variable: row"]
  ]);
});

test("an action that changes the rows picked asks first or offers Undo", () => {
  const { undo: _undo, ...plain } = APPROVE;
  assert.deepEqual(problems(withAction(plain)), [
    ["screens.main.content[0].select.actions[0]", 'changes every row picked at once, so it asks first or offers Undo: give it "confirm", such as "Approve the orders picked?", or "undo" steps that take it back.']
  ]);
  assert.deepEqual(problems(withAction({ ...plain, confirm: "=\"Approve \" + string(size(rows)) + \" orders?\"" })), []);
});

test("select is a list's: cards are refused it", () => {
  assert.deepEqual(problems({ ...PIECE, kind: "cards" }), [
    ["screens.main.content[0].select", "the cards kind doesn't take select; list does."]
  ]);
});

test("select's actions are refused in the wrong shape", () => {
  assert.deepEqual(problems({ ...PIECE, select: { actions: [] } }), [
    ["screens.main.content[0].select", 'is { "actions": [1 to 3 actions] }, each { "label": "Approve", "icon"?, "do": [steps on "=rows", the rows picked], "confirm"?, "undo"? }.']
  ]);
});

test("a select action's steps are stored by field ids and shown by names", () => {
  const { definition, errors } = toIds({ home: "main", screens: { main: { content: [PIECE] } } }, TABLES);
  assert.deepEqual(errors, []);
  const stored = definition.screens.main.content[0].select.actions[0];
  assert.deepEqual(stored.do[0].update.set, { f_status: "Approved", f_count: "=row.f_count + 1.0" });
  assert.deepEqual(toNames(definition, TABLES).screens.main.content[0], PIECE);
});

test("a tryout tells a list's select, its actions as presses, and the phone its Select", async () => {
  const runtime = { query: async () => ({ records: [{ id: "7", title: "Bread", status: "Pending", count: 0 }], total: 1 }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const list = { type: "list", rows: "=data.all", title: "=row.title", empty: "No orders waiting.", select: { actions: [APPROVE] } };
  const prepared = { version: { draft: true }, definition: { home: "main", screens: { main: { data: { all: { from: "orders" } }, content: [list] } } }, tables: TABLES, functions: undefined };
  const { shown, phone } = await trial.tryScreen({ options: {} }, { slug: "orders" }, { prepared, phone: true });
  const [part] = shown.parts;
  assert.deepEqual([part.picks, part.presses], [
    { actions: ["Approve"], most: 200 },
    [{ label: "Approve", press: "content/0/select/actions/0/do" }, { label: "Approve (Undo)", press: "content/0/select/actions/0/undo" }]
  ]);
  assert.deepEqual(phone.parts, ["list of 1: Bread, with Select over it to pick rows together for Approve"]);
});
