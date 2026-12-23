import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fieldByNames } from "../../packages/apps/src/shared/calculated.js";
import { appsHome, startAppsOnce } from "../support/appsHome.mjs";

// A choice field's moves (D-334): which values it may go to from each, who may make a move and a date (or date-and-time) field stamped
// when a value is reached, kept by the data gate on every save, whoever makes it (a form, an import, a script's run). A
// choice field without moves, as every one stored before them, takes any of its choices as it always did. Each test
// makes its own home on the file's started features.

let shared;
before(async () => {
  shared = await startAppsOnce();
});
after(() => shared.stop());

/** A Deals table whose stage starts as New and moves on to Won or Lost, both final; only owners and admins win a deal. */
const DEALS = {
  key: "deals",
  fields: [
    { key: "title", type: "text" },
    {
      key: "stage",
      type: "choice",
      choices: ["New", "Won", "Lost"],
      moves: { "": ["New"], New: ["Won", "Lost"], by: { Won: ["owner", "admin"] }, stamp: { Won: "won_on" } }
    },
    { key: "won_on", type: "date" }
  ]
};

/** A refusal as a person meets it: its status, code and the words they read. */
const refusal = async (work) => {
  const error = await work.then(() => null, (caught) => caught);
  assert.ok(error, "refused");
  return { status: error.status, code: error.code, message: error.message };
};

/** The home's first person made one of its owners. */
const ownerIn = (home) => home.knex("workspace_memberships")
  .insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" })
  .onConflict(["workspace_id", "user_id"])
  .merge();

/** A new person in the home as `role`, gone when the test ends: a data gate ctx as them. */
async function personIn(context, home, name, role) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const id = String((await home.knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp}`, display_name: name
  }).returning("id"))[0].id);
  context.after(() => home.knex("users").where({ id }).del());
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: id, role_sid: role, status: "active" });
  return { options: home.memberOptions(id, home.workspace, { role, permissions: [] }), actor: { type: "person", id, name }, via: { kind: "data" } };
}

/** A new home, its first person an owner, with `table`: the owner's ctx and the table's fields by key. */
async function homeWith(context, table = DEALS) {
  const home = await appsHome(context, { shared, slug: "apps-moves" });
  await ownerIn(home);
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const made = await home.apps.registry.createTable(actor, table, home.options);
  const field = (key) => made.fields.find((entry) => entry.key === key).id;
  return { home, actor, ctx: home.ctx(actor), gate: home.apps.gate, field };
}

test("a move the field allows saves, and stamps its date field with today in the home's time zone", async (context) => {
  // 11:30 UTC on 20 December is already the 21st in Kiritimati (UTC+14).
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T11:30:00.000Z") });
  const { home, actor, ctx, gate, field } = await homeWith(context);
  await home.apps.homeZone.chooseZone(actor, "Pacific/Kiritimati", home.options);
  const deal = await gate.create(ctx, "deals", { title: "Acme", stage: "New" });
  assert.equal(deal[field("won_on")], null);
  const won = await gate.update(ctx, "deals", deal.id, { stage: "Won" });
  assert.deepEqual([won[field("stage")], won[field("won_on")]], ["Won", "2026-12-21"]);
});

// A to-do done at a moment, or a post put out, keeps when: a date-and-time field is stamped with the moment of the move.
test("a move stamps a date-and-time field with the moment it's made", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T11:30:00.000Z") });
  const { ctx, gate, field } = await homeWith(context, {
    key: "deals",
    fields: [{ key: "stage", type: "choice", choices: ["New", "Won"], moves: { New: ["Won"], stamp: { Won: "won_at" } } }, { key: "won_at", type: "datetime" }]
  });
  const deal = await gate.create(ctx, "deals", { stage: "New" });
  const won = await gate.update(ctx, "deals", deal.id, { stage: "Won" });
  assert.deepEqual([won[field("stage")], won[field("won_at")]], ["Won", "2026-12-20T11:30:00.000Z"]);
});

// A record added as it was (a cash-up typed in late, a ticket brought over resolved last week) keeps the day it gives.
test("a save that gives the stamped date itself keeps it, made new or changed to a new day", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T11:30:00.000Z") });
  const { ctx, gate, field } = await homeWith(context, { ...DEALS, fields: DEALS.fields.map((entry) => (entry.key === "stage" ? { ...entry, moves: { New: ["Won"], stamp: { Won: "won_on" } } } : entry)) });
  const made = await gate.create(ctx, "deals", { title: "Acme", stage: "Won", won_on: "2026-12-14" });
  assert.equal(made[field("won_on")], "2026-12-14");
  const deal = await gate.create(ctx, "deals", { title: "Bolt", stage: "New", won_on: "2026-12-01" });
  const won = await gate.update(ctx, "deals", deal.id, { stage: "Won", won_on: "2026-12-15" });
  assert.equal(won[field("won_on")], "2026-12-15");
  const other = await gate.create(ctx, "deals", { title: "Core", stage: "New", won_on: "2026-12-01" });
  assert.equal((await gate.update(ctx, "deals", other.id, { stage: "Won", won_on: "2026-12-01" }))[field("won_on")], "2026-12-20", "the day it had is no day of its own");
});

test("a move the field doesn't list is refused in words, and the record keeps its value", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const deal = await gate.create(ctx, "deals", { title: "Acme", stage: "New" });
  await gate.update(ctx, "deals", deal.id, { stage: "Lost" });
  assert.deepEqual(await refusal(gate.update(ctx, "deals", deal.id, { stage: "New" })),
    { status: 422, code: "apps_move_not_allowed", message: "Stage can't go from Lost to New." });
  assert.equal((await gate.get(ctx, "deals", deal.id))[field("stage")], "Lost");
});

test("a new record starts only at a value the field starts at", async (context) => {
  const { ctx, gate } = await homeWith(context);
  assert.deepEqual(await refusal(gate.create(ctx, "deals", { title: "Acme", stage: "Won" })),
    { status: 422, code: "apps_move_not_allowed", message: "Stage can't start as Won." });
});

test("a member can't make a move only owners and admins may, and an admin can", async (context) => {
  const { home, ctx, gate, field } = await homeWith(context);
  const kim = await personIn(context, home, "Kim", "member");
  const lee = await personIn(context, home, "Lee", "admin");
  const deal = await gate.create(ctx, "deals", { title: "Acme", stage: "New" });
  assert.deepEqual(await refusal(gate.update(kim, "deals", deal.id, { stage: "Won" })),
    { status: 403, code: "apps_move_role", message: "Only owners and admins can move Stage to Won." });
  assert.equal((await gate.update(lee, "deals", deal.id, { stage: "Won" }))[field("stage")], "Won");
});

test("an import's rows are held to where the field starts, naming each row refused", async (context) => {
  const { ctx, gate, field } = await homeWith(context);
  const rows = [{ [field("title")]: "Acme", [field("stage")]: "New" }, { [field("title")]: "Bolt", [field("stage")]: "Won" }];
  assert.deepEqual(await gate.importRecords(ctx, "deals", rows), { imported: 0, errors: [{ row: 3, message: "Stage can't start as Won." }] });
  assert.equal(await gate.count(ctx, "deals"), 0);
});

test("a script's records.update is held to the field's moves", async (context) => {
  const { home, actor, ctx, gate, field } = await homeWith(context);
  const { apps, scripts } = home.apps;
  await apps.createApp(actor, { name: "Sales" }, home.options);
  const code = `async function main(input) {
    if (!input.id) return "none";
    try {
      await records.update("deals", input.id, { stage: "Won" });
      return "moved";
    } catch (error) {
      return error.message;
    }
  }`;
  // Its saved test only reads its input: the move is the gate's, on the home's records.
  const tests = [{ name: "no deal", input: {}, expect: "none" }];
  assert.deepEqual((await scripts.save(actor, "sales", { key: "win", kind: "action", summary: "Wins a deal", code, tests }, home.options)).errors, []);
  await apps.publish(actor, "sales", {}, home.options);
  const deal = await gate.create(ctx, "deals", { title: "Acme", stage: "New" });
  await gate.update(ctx, "deals", deal.id, { stage: "Lost" });
  const appId = (await apps.find("sales", home.options)).id;
  assert.equal(await scripts.runNamed("action", appId, "win", { id: deal.id }, { kind: "button" }, null, home.options), "Stage can't go from Lost to Won.");
  assert.equal((await gate.get(ctx, "deals", deal.id))[field("stage")], "Lost");
});

test("a choice field without moves takes any of its choices, as before, and stamps nothing", async (context) => {
  const { ctx, gate, field } = await homeWith(context, {
    key: "deals",
    fields: [{ key: "stage", type: "choice", choices: ["New", "Won"] }, { key: "won_on", type: "date" }]
  });
  const deal = await gate.create(ctx, "deals", { stage: "Won" });
  const back = await gate.update(ctx, "deals", deal.id, { stage: "New" });
  assert.deepEqual([back[field("stage")], back[field("won_on")]], ["New", null]);
});

test("moves naming a value the field doesn't have, or a stamp on a field that isn't a date or a date and time, are refused when it's made", async (context) => {
  const home = await appsHome(context, { shared, slug: "apps-moves" });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const make = (moves) => refusal(home.apps.registry.createTable(actor, {
    key: "deals",
    fields: [{ key: "title", type: "text" }, { key: "stage", type: "choice", choices: ["New", "Won"], moves }]
  }, home.options));
  assert.deepEqual(await make({ New: ["Done"] }),
    { status: 400, code: "apps_field_moves_invalid", message: "stage's moves: \"Done\" isn't one of its choices." });
  assert.deepEqual(await make({ New: ["Won"], stamp: { Won: "title" } }),
    { status: 400, code: "apps_field_moves_invalid", message: "stage's moves: the stamp for Won must be a date or date-and-time field of the table, and title isn't." });
});

test("a field's moves are stored with its stamp's field by id, and shown by names", async (context) => {
  const { home, field } = await homeWith(context);
  const [table] = await home.apps.registry.loadTables(home.options);
  const stage = table.fields.find((entry) => entry.key === "stage");
  assert.deepEqual(stage.options.moves.stamp, { Won: field("won_on") });
  assert.deepEqual(fieldByNames(table, stage).options.moves, DEALS.fields[1].moves);
});
