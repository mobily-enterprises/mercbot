import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { withTemplateState } from "../../packages/apps/src/server/templateFollow.js";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { appsHome, holdRegistryClock, startAppsOnce } from "../support/appsHome.mjs";
import { NO_CONNECTED_APPS, startApps } from "../support/appsFeatures.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// An app's records move with its template's new versions (D-169): a template's upgrades, fills and copies, run once each
// by the update that first meets them, in the update's own transaction, all or nothing; Has updates warns the person
// and hands a failure to the Builder; the Builder runs the same steps by hand. On the test database, through the apps
// feature as the server starts it.

const { TEMPLATES } = __testables;
const LAB_DESCRIPTION = "A template of the upgrades' tests.";

/**
 * A ready-made template of the test's own, `key`, in the templates the server reads (this file's process only) until
 * the test's `cleanup` takes it off again, so no later test sees it: old
 * tables (groups and items, as an earlier version kept them), the new ones its upgrades move them to, and codes, unique.
 * Its `upgrades` change as the test "releases" a new version.
 */
function labTemplate(key, cleanup) {
  const template = {
    key,
    name: `Lab ${key}`,
    glyph: "science",
    color: "#1E86FC",
    audiences: ["personal"],
    description: LAB_DESCRIPTION,
    tables: [
      { key: "lab_old_groups", fields: [{ key: "name", type: "text", required: true }, { key: "moved", type: "yesno" }] },
      { key: "lab_old_items", fields: [{ key: "title", type: "text", required: true }, { key: "group", type: "link", target: "lab_old_groups" }] },
      { key: "lab_groups", fields: [{ key: "name", type: "text", required: true }] },
      { key: "lab_things", fields: [{ key: "name", type: "text", required: true }, { key: "kind", type: "choice", choices: ["Food", "Other"] }, { key: "place", type: "text" }, { key: "label", type: "text" }, { key: "group", type: "link", target: "lab_groups" }] },
      { key: "lab_codes", fields: [{ key: "code", type: "text", unique: true }] }
    ],
    definition: { home: "main", screens: { main: { content: [{ type: "text", value: "Lab" }] } } },
    upgrades: []
  };
  TEMPLATES.push(template);
  cleanup.after(() => TEMPLATES.splice(TEMPLATES.indexOf(template), 1));
  return template;
}

// The upgrades a new version of the lab brings.
const MOVE_OLD = Object.freeze({
  id: "move-old-lists",
  note: "The old groups and items move to the new tables.",
  steps: [
    { copy: { from: "lab_old_groups", to: "lab_groups", values: { name: "name" }, markSource: { moved: true } } },
    { copy: { from: "lab_old_items", where: "=title != 'skip me'", to: "lab_things", values: { name: "title", group: "group", kind: { value: "Food" } } } }
  ]
});
const PLACES = Object.freeze({
  id: "places",
  note: "Things without a place are in the pantry.",
  steps: [{ fill: { table: "lab_things", field: "place", value: "Pantry", where: "=name != 'Nowhere'" } }]
});
// Two old items of the same title, copied to a unique code: its second step fails as it runs.
const CODES = Object.freeze({
  id: "codes",
  note: "Every thing gets its code.",
  steps: [
    { fill: { table: "lab_things", field: "place", value: "Shelf" } },
    { copy: { from: "lab_old_items", to: "lab_codes", values: { code: "title" } } }
  ]
});

// The apps features started once for the file (each test's home, lab and rows are its own): on a home without bots,
// and with the bots' real records. A lab whose Builder takes over its own way (`extras`), or whose statements a test
// counts (`alone`), starts its own, on a connection nothing else in the file uses.
const fileCleanup = cleanupStack({ after: test.after });
let withoutBots = null;
let withBots = null;
test.before(async () => {
  withoutBots = await startAppsOnce();
  fileCleanup.after(() => withoutBots.stop());
  const knex = await connectTestDatabase();
  fileCleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, fileCleanup);
  const started = await startApps({ knex, records });
  fileCleanup.after(() => started.stop());
  withBots = { knex, started, records };
});

/** A home for one test with the lab installed and published, as its owner, and the reads the checks make. */
async function labHome(context, slug, { key, records, extras, alone = false } = {}) {
  const cleanup = cleanupStack(context);
  let knex;
  let botRecords;
  let home;
  if (extras || alone) {
    knex = await connectTestDatabase();
    cleanup.after(() => knex.destroy());
    botRecords = records === "real" ? await startBotRecords(knex, cleanup) : undefined;
    home = await appsHome(cleanup, { slug, knex, ...(botRecords ? { records: botRecords } : {}), extras });
  } else {
    const shared = records === "real" ? withBots : withoutBots;
    knex = shared.knex;
    botRecords = shared.records;
    home = await appsHome(cleanup, { slug, shared });
  }
  const { workspaceId, userId, options, apps: capability } = home;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const template = labTemplate(key ?? slug, cleanup);
  const ctx = home.ctx({ type: "person", id: String(userId), name: "Pat" });
  const { app } = await capability.installTemplate(ctx, template.key);
  await capability.apps.publish(ctx.actor, app.slug, { canManage: true }, options);
  /** A table's live records by field key (and their id), links by id, in id order. */
  const rows = async (table) => {
    const tables = await capability.registry.loadTables(options);
    const shape = tables.find((entry) => !entry.obsolete && entry.key === table);
    const { records: found } = await capability.gate.read(ctx, table, { page: { size: 200 }, sort: [] });
    return found
      .sort((a, b) => Number(a.id) - Number(b.id))
      .map((record) => ({ id: record.id, ...Object.fromEntries(shape.fields.filter((field) => !field.obsolete).map((field) => [field.key, record[field.id]?.id ?? record[field.id]])) }));
  };
  const add = (table, values) => capability.gate.create(ctx, table, values);
  const appRow = () => knex("apps").where({ id: app.id }).first("template_version", "template_upgrades", "forked_at", "live_version_id", "draft_version_id");
  /** What the home's apps list says of it: whether it's a fork, and whether Has updates shows. */
  const shown = async () => {
    const { forked, templateUpdate } = withTemplateState((await capability.apps.get(app.slug, {}, options)).app);
    return { forked, templateUpdate };
  };
  return { ...home, knex, cleanup, capability, template, ctx, app, rows, add, appRow, shown, botRecords };
}

/** Kim, a new member of the lab's home (not an owner or admin): her id, her call options and her data gate ctx. */
async function memberKim(lab) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [kim] = await lab.knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim" }).returning("id");
  const kimId = String(kim.id);
  lab.cleanup.after(() => lab.knex("users").where({ id: kimId }).del());
  await lab.knex("workspace_memberships").insert({ workspace_id: lab.workspaceId, user_id: kimId, role_sid: "member", status: "active" });
  const options = lab.memberOptions(kimId, lab.workspace, { role: "member", permissions: [] });
  return { kimId, options, ctx: { options, actor: { type: "person", id: kimId, name: "Kim" }, via: { kind: "data" } } };
}

/** The Builder's tools in a chat on `call`'s behalf, as the Builder has them. */
const builderTools = (lab, call) => buildAppTools({ apps: lab.capability, directory: lab.botRecords.directory, call, botId: "1", conversationId: null, userId: null, isBuilder: true, after: [], attempted: [], via: null, postLead: async () => {}, attempt: async () => ({ status: "waiting_for_approval" }) });

test("an install marks every upgrade its template has as done", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "upg-install", shared: withoutBots });
  const template = labTemplate("upg-install", cleanup);
  template.upgrades = [MOVE_OLD, PLACES];
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, template.key);
  const row = await home.knex("apps").where({ id: app.id }).first("template_upgrades");
  assert.deepEqual(row.template_upgrades, ["move-old-lists", "places"]);
  // So its update, at the same version, runs none of them.
  const { upgrades } = await home.apps.updateFromTemplate(ctx, app.slug);
  assert.deepEqual(upgrades, []);
});

test("a fill sets only the empty values its where keeps, to a constant or from another field", async (context) => {
  const lab = await labHome(context, "upg-fill");
  await lab.add("lab_things", { name: "Milk" });
  await lab.add("lab_things", { name: "Rice", place: "Cupboard" });
  await lab.add("lab_things", { name: "Nowhere" });
  lab.template.upgrades = [PLACES];
  const { upgrades } = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(upgrades, [{ id: "places", note: PLACES.note, steps: [{ fill: "Lab things: Place", filled: 1 }] }]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => [thing.name, thing.place]), [["Milk", "Pantry"], ["Rice", "Cupboard"], ["Nowhere", null]]);
  // From another field of the same record: only where it's empty and the other isn't.
  await lab.add("lab_things", { name: "Tea", label: "Green tea" });
  const fromName = await lab.capability.gate.upgrade(lab.ctx, [{ fill: { table: "lab_things", field: "label", from: "name" } }]);
  assert.deepEqual(fromName.steps, [{ fill: "Lab things: Label", filled: 3 }]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.label), ["Milk", "Rice", "Nowhere", "Green tea"]);
  // Each change is in the record's history, by the upgrade.
  const audit = await lab.knex("audit_events").where({ workspace_id: lab.workspaceId, action: "update" }).orderBy("id").first("via", "actor");
  assert.deepEqual([audit.via, audit.actor.name], [{ kind: "upgrade", app: lab.app.slug, template: lab.template.key, upgrade: "places" }, "Pat"]);
});

test("a copy makes each record once, its links carried to the copies, and marks what it copied", async (context) => {
  const lab = await labHome(context, "upg-copy");
  const veg = await lab.add("lab_old_groups", { name: "Veg" });
  const dairy = await lab.add("lab_old_groups", { name: "Dairy" });
  await lab.add("lab_old_items", { title: "Carrots", group: veg.id });
  await lab.add("lab_old_items", { title: "Milk", group: dairy.id });
  await lab.add("lab_old_items", { title: "skip me", group: dairy.id });
  lab.template.upgrades = [MOVE_OLD];
  const { upgrades } = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(upgrades[0].steps, [
    { copy: "Lab old groups to Lab groups", copied: 2, marked: 2 },
    { copy: "Lab old items to Lab things", copied: 2, marked: 0 }
  ]);
  const groups = await lab.rows("lab_groups");
  assert.deepEqual(groups.map((group) => group.name), ["Veg", "Dairy"]);
  const things = await lab.rows("lab_things");
  // Each thing's group is the copy of its old group, never the old one.
  assert.deepEqual(things.map((thing) => [thing.name, thing.kind, thing.group]), [["Carrots", "Food", groups[0].id], ["Milk", "Food", groups[1].id]]);
  assert.deepEqual((await lab.rows("lab_old_groups")).map((group) => group.moved), [true, true]);
  assert.deepEqual((await lab.appRow()).template_upgrades, ["move-old-lists"]);
});

// A record's id is a number kept as text (AnyAPI's logical id), so "100" sorts before "99" as text: the copies follow
// their sources in number order whatever the ids, here a last one of 3 digits before a first one of 4.
test("a copy makes its records in the order of their sources' ids, across a digit boundary", async (context) => {
  const lab = await labHome(context, "upg-copy-order");
  const [{ last }] = (await lab.knex.raw("select last_value as last from any_records_id_seq")).rows;
  // The next ids are 10^n - 2, 10^n - 1, 10^n, 10^n + 1 for the smallest n past the ids made so far.
  const boundary = 10 ** String(Number(last) + 3).length;
  await lab.knex.raw("select setval('any_records_id_seq', ?)", [boundary - 3]);
  const names = ["Veg", "Fruit", "Dairy", "Bread"];
  const made = [];
  for (const name of names) made.push(await lab.add("lab_old_groups", { name }));
  assert.deepEqual(made.map((group) => Number(group.id)), [boundary - 2, boundary - 1, boundary, boundary + 1]);
  lab.template.upgrades = [MOVE_OLD];
  await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual((await lab.rows("lab_groups")).map((group) => group.name), names);
});

test("an update runs each upgrade once: the next runs nothing again", async (context) => {
  const lab = await labHome(context, "upg-once");
  const veg = await lab.add("lab_old_groups", { name: "Veg" });
  await lab.add("lab_old_items", { title: "Carrots", group: veg.id });
  lab.template.upgrades = [MOVE_OLD];
  await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  lab.template.upgrades = [MOVE_OLD, PLACES];
  const { upgrades } = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(upgrades.map((upgrade) => upgrade.id), ["places"], "only the new one");
  const again = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(again.upgrades, []);
  assert.deepEqual((await lab.rows("lab_groups")).map((group) => group.name), ["Veg"], "copied once");
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.name), ["Carrots"]);
  assert.deepEqual((await lab.appRow()).template_upgrades, ["move-old-lists", "places"]);
});

test("a second step that fails undoes the first step and the whole update, naming the upgrade, the step and why", async (context) => {
  const lab = await labHome(context, "upg-undo");
  await lab.add("lab_things", { name: "Milk" });
  await lab.add("lab_old_items", { title: "Jam" });
  await lab.add("lab_old_items", { title: "Jam" });
  const before = await lab.appRow();
  const draftBefore = await lab.knex("app_versions").where({ app_id: lab.app.id }).orderBy("id").select("id", "summary", "definition");
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, new" }] } } };
  // An upgrade that goes through, then one whose second step fails.
  lab.template.upgrades = [PLACES, CODES];
  const error = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug).catch((thrown) => thrown);
  assert.equal(error.code, "apps_template_upgrade_failed");
  assert.deepEqual([error.params.upgrade, error.params.step, error.params.what], ["codes", 2, "copy Lab old items to Lab codes"]);
  assert.deepEqual(error.params.ran, [{ id: "places", note: PLACES.note, steps: [{ fill: "Lab things: Place", filled: 1 }] }], "the upgrade before it, undone with it");
  assert.equal(error.params.why, "Code: another record already has that, and each record's must be different.");
  assert.deepEqual(error.params.done, [{ fill: "Lab things: Place", filled: 0 }], "the step before it (Places had filled it), undone with it");
  assert.equal(error.message, `Lab upg-undo's update couldn't bring its data along, so nothing changed: its upgrade "codes" (${CODES.note}) stopped at step 2 (copy Lab old items to Lab codes): Code: another record already has that, and each record's must be different.`);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.place), [null], "the first upgrade's fill is undone");
  assert.deepEqual(await lab.rows("lab_codes"), []);
  assert.deepEqual(await lab.appRow(), before, "its version, upgrades and draft as they were");
  assert.deepEqual(await lab.knex("app_versions").where({ app_id: lab.app.id }).orderBy("id").select("id", "summary", "definition"), draftBefore);
  // The same steps on their own: the first step's fill goes with the second's failure.
  const alone = await lab.capability.gate.upgrade(lab.ctx, CODES.steps).catch((thrown) => thrown);
  assert.deepEqual([alone.code, alone.params.step, alone.params.done], ["apps_upgrade_step_failed", 2, [{ fill: "Lab things: Place", filled: 1 }]]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.place), [null]);
});

test("a copy of more than 10,000 records is refused in words, and nothing is copied", async (context) => {
  const lab = await labHome(context, "upg-cap");
  const tables = await lab.capability.registry.loadTables(lab.options);
  const old = tables.find((table) => table.key === "lab_old_items");
  const title = old.fields.find((field) => field.key === "title");
  // 10,001 old items, "Item 0" to "Item 10000", in one statement, as AnyAPI stores a record: its id as its logical id and
  // its title in the title's place. Through AnyAPI's postMany, which checks each record, they took 3.4 s.
  const { tenant_id: tenant, slot_column: slot } = await lab.knex("any_field_configs")
    .join("any_resource_configs", "any_resource_configs.id", "any_field_configs.resource_config_id")
    .where({ "any_resource_configs.resource": old.id, "any_field_configs.field_name": title.id })
    .first("any_resource_configs.tenant_id", "any_field_configs.slot_column");
  await lab.knex.raw(
    `insert into any_records (id, logical_id, tenant_id, resource, ??, created_at, updated_at)
     select id, id::text, ?, ?, 'Item ' || n, now(), now() from (select nextval('any_records_id_seq') as id, n from generate_series(0, 10000) as n) as made`,
    [slot, tenant, old.id]
  );
  assert.equal((await lab.capability.gate.grandTotal(lab.ctx, "lab_old_items")).count, 10001, "the old items, as the gate reads them");
  lab.template.upgrades = [{ id: "all", note: "Everything moves.", steps: [{ copy: { from: "lab_old_items", to: "lab_things", values: { name: "title" } } }] }];
  const error = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug).catch((thrown) => thrown);
  assert.equal(error.code, "apps_template_upgrade_failed");
  assert.equal(error.params.why, "It would copy more than 10,000 records of Lab old items to Lab things, and a step copies at most 10,000: narrow it with a where, and copy the rest in another step.");
  assert.equal((await lab.capability.gate.grandTotal(lab.ctx, "lab_things")).count, 0);
});

test("an upgrade keeps to its home and to private tables the person may not change", async (context) => {
  const lab = await labHome(context, "upg-fences");
  const other = await labHome(context, "upg-fences-other", { key: "upg-fences-2" });
  await lab.add("lab_things", { name: "Milk" });
  await other.add("lab_things", { name: "Bread" });
  lab.template.upgrades = [PLACES];
  await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual((await other.rows("lab_things")).map((thing) => thing.place), [null], "another home's records are its own");
  // A member who may not change a private table can't upgrade it: refused, and nothing changes.
  const { ctx: asKim } = await memberKim(lab);
  await lab.capability.registry.chooseAccess(lab.ctx.actor, "lab_things", { read: "everyone", change: "managers" }, lab.options);
  await lab.add("lab_things", { name: "Tea" });
  const refused = await lab.capability.gate.upgrade(asKim, PLACES.steps).catch((thrown) => thrown);
  assert.deepEqual([refused.code, refused.params.why], ["apps_upgrade_step_failed", "Lab things is private: only owners and admins can change its records."]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => [thing.name, thing.place]), [["Milk", "Pantry"], ["Tea", null]]);
});

test("the compare says what happens to the records: new fields left empty, tables left behind, the upgrades that will run", async (context) => {
  const lab = await labHome(context, "upg-compare");
  await lab.add("lab_things", { name: "Milk" });
  await lab.add("lab_things", { name: "Rice" });
  // The live version showed the old items, which the new version no longer does.
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab" }] } } };
  const old = { home: "main", screens: { main: { data: { items: { from: "lab_old_items" } }, content: [{ type: "table", rows: "=data.items", columns: [{ field: "title", label: "Title" }], empty: "Nothing here yet." }] } } };
  assert.deepEqual((await lab.capability.apps.saveDraft(lab.ctx.actor, lab.app.slug, old, "Old", lab.options, { fromTemplate: true })).errors, []);
  await lab.add("lab_old_items", { title: "Jam" });
  lab.template.tables = lab.template.tables.filter((table) => !table.key.startsWith("lab_old")).map((table) => (table.key === "lab_things" ? { ...table, fields: [...table.fields, { key: "best_before", type: "date", label: "Best before" }] } : table));
  lab.template.upgrades = [PLACES];
  const { data } = await lab.capability.compareWithTemplate(lab.options, lab.app.slug);
  assert.deepEqual(data, {
    emptyFields: [{ table: "lab_things", field: "best_before", label: "Best before", records: 2, filledBy: null }],
    unusedTables: [{ table: "lab_old_items", records: 1, movedBy: null }],
    upgrades: [{ id: "places", note: PLACES.note, steps: ["fill Lab things's place"] }]
  });
});

test("the compare counts the records of 1 table and of 5 in the same statements", async (context) => {
  // A new field in each of `extended` (left empty in their records), and the old tables, which the live version showed,
  // left behind by the new version.
  const compared = async (slug, extended, old) => {
    const lab = await labHome(context, slug, { alone: true });
    for (const [table, values] of [["lab_old_groups", { name: "Dairy" }], ["lab_old_items", { title: "Jam" }], ["lab_groups", { name: "Fridge" }], ["lab_things", { name: "Milk" }], ["lab_codes", { code: "M1" }]]) {
      await lab.add(table, values);
    }
    const screen = { home: "main", screens: { main: { data: Object.fromEntries(old.map((table) => [table, { from: table }])), content: old.map((table) => ({ type: "table", rows: `=data.${table}`, columns: [{ field: "id", label: "Id" }], empty: "Nothing here yet." })) } } };
    assert.deepEqual((await lab.capability.apps.saveDraft(lab.ctx.actor, lab.app.slug, screen, "Old", lab.options, { fromTemplate: true })).errors, []);
    lab.template.tables = lab.template.tables
      .filter((table) => !table.key.startsWith("lab_old"))
      .map((table) => (extended.includes(table.key) ? { ...table, fields: [...table.fields, { key: "note", type: "text", label: "Note" }] } : table));
    let data = null;
    const statements = await queriesDuring(lab.knex, async () => ({ data } = await lab.capability.compareWithTemplate(lab.options, lab.app.slug)), { matching: /\bcount\(/iu });
    return { statements, data };
  };
  const few = await compared("upg-counts-few", ["lab_things"], []);
  const many = await compared("upg-counts-many", ["lab_groups", "lab_things", "lab_codes"], ["lab_old_groups", "lab_old_items"]);
  assert.deepEqual(few.data.emptyFields, [{ table: "lab_things", field: "note", label: "Note", records: 1, filledBy: null }]);
  assert.deepEqual([many.data.emptyFields, many.data.unusedTables], [
    ["lab_groups", "lab_things", "lab_codes"].map((table) => ({ table, field: "note", label: "Note", records: 1, filledBy: null })),
    // In the order the stored draft names them.
    [{ table: "lab_old_items", records: 1, movedBy: null }, { table: "lab_old_groups", records: 1, movedBy: null }]
  ]);
  assert.equal(many.statements, few.statements, `5 tables took ${many.statements} counts, 1 took ${few.statements}`);
});

test("an upgrade's queries are as many for 500 records as for 5", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const counted = async (slug, count) => {
    const lab = await labHome(context, slug, { alone: true });
    const api = await lab.capability.anyapi.instanceFor(lab.workspaceId);
    const tables = await lab.capability.registry.loadTables(lab.options);
    const id = (table, field) => tables.find((entry) => entry.key === table).fields.find((entry) => entry.key === field).id;
    const groups = tables.find((table) => table.key === "lab_old_groups").id;
    const items = tables.find((table) => table.key === "lab_old_items").id;
    const { data: made } = await api.resources[groups].postMany({ data: Array.from({ length: count }, (_, index) => ({ [id("lab_old_groups", "name")]: `G${index}` })), returning: "minimal" }, { includeObsolete: true });
    await api.resources[items].postMany({ data: made.map((group, index) => ({ [id("lab_old_items", "title")]: `I${index}`, [id("lab_old_items", "group")]: String(group.id) })), returning: "minimal" }, { includeObsolete: true });
    const steps = [...MOVE_OLD.steps, ...PLACES.steps];
    return queriesDuring(lab.knex, () => lab.capability.gate.upgrade(lab.ctx, steps));
  };
  const few = await counted("upg-cost-few", 5);
  const many = await counted("upg-cost-many", 500);
  assert.equal(many, few);
});

// A home whose Builder takes a failed update over, its turn going nowhere.
const TAKES_OVER = Object.freeze({ records: "real", extras: { inputs: { "mercbot.app-connected": { ...NO_CONNECTED_APPS, builderTakesOver: async () => {} } } } });

// A failed update leaves the app exactly as it was, so it isn't a fork (the owner, 30 Nov: "Why am I not getting the
// ability to just update?"): it still follows its template, and Has updates still offers Update once things are fixed.
// These two once answered `forked: true` and left `forked_at` set; a fork's update is an AI merge, which these apps,
// never changed, don't need.
test("Has updates: an upgrade that fails changes nothing, warns the person, and the Builder takes over in its chat", async (context) => {
  const turns = [];
  const connected = { ...NO_CONNECTED_APPS, builderTakesOver: async (options, turn) => turns.push(turn) };
  const lab = await labHome(context, "upg-handoff", { records: "real", extras: { inputs: { "mercbot.app-connected": connected } } });
  await lab.add("lab_things", { name: "Milk" });
  await lab.add("lab_old_items", { title: "Jam" });
  await lab.add("lab_old_items", { title: "Jam" });
  const before = await lab.appRow();
  lab.template.upgrades = [CODES];
  // The template "improves": a new version of it.
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } };
  const result = await lab.capability.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  // The home had no bots: its main bot is made, and is its Builder.
  const [main] = await lab.knex("bots").where({ workspace_id: lab.workspaceId }).select("id", "name", "is_main");
  assert.deepEqual([main.name, main.is_main], ["Mercbot", true]);
  const chat = await lab.knex("conversations").where({ workspace_id: lab.workspaceId, app_id: lab.app.id }).first("id");
  assert.deepEqual(result, {
    updated: false,
    failed: true,
    warning: "Lab upg-handoff's update couldn't bring your records along, so nothing changed: Lab upg-handoff and its records are as they were. " +
      `The step that failed: copy Lab old items to Lab codes (${CODES.note}): Code: another record already has that, and each record's must be different. ` +
      "Mercbot, your Builder, is taking over in its chat for Lab upg-handoff: it explains what went wrong and finishes the update with you, " +
      "changing nothing until you say yes. That's AI work, counted in Spending.",
    failure: { upgrade: "codes", note: CODES.note, step: 2, what: "copy Lab old items to Lab codes", why: "Code: another record already has that, and each record's must be different." },
    builder: { id: String(main.id), name: "Mercbot", chatId: String(chat.id) }
  });
  // The Builder's chat for the app gets the person's turn with the failure, for it to explain and finish by hand.
  assert.equal(turns.length, 1);
  assert.equal(turns[0].chatId, String(chat.id));
  assert.equal(turns[0].text, [
    "I pressed Update on Lab upg-handoff, and its template's new version couldn't bring our records along, so nothing changed: Lab upg-handoff is as it was, with its records, and still follows its template.",
    `The upgrade that failed: "codes" (${CODES.note}), at step 2 (copy Lab old items to Lab codes): Code: another record already has that, and each record's must be different.`,
    'Its steps before that, undone with it: {"fill":"Lab things: Place","filled":1}.',
    "Please explain what went wrong, in plain words. Then finish the update by hand: template_compare first, then, when I say yes, template_update and app_data_upgrade for the records (a dry run first, telling me its counts). Change nothing until I say yes."
  ].join("\n\n"));
  // Nothing changed: its records, its live version, the version it had.
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.place), [null]);
  const after = await lab.appRow();
  assert.deepEqual([after.live_version_id, after.template_version, after.template_upgrades], [before.live_version_id, before.template_version, []]);
});

// Update all (D-221, the owner, 3 Dec 2026: "Update all only names failures"): an app whose update fails there is
// named and left as it was, with no Builder turn, which is AI work; its own Has updates hands it over as above.
test("an update taken by Update all that fails warns, changes nothing and hands nothing to the Builder", async (context) => {
  const turns = [];
  const connected = { ...NO_CONNECTED_APPS, builderTakesOver: async (options, turn) => turns.push(turn) };
  const lab = await labHome(context, "upg-all-fail", { records: "real", extras: { inputs: { "mercbot.app-connected": connected } } });
  await lab.add("lab_old_items", { title: "Jam" });
  await lab.add("lab_old_items", { title: "Jam" });
  lab.template.upgrades = [CODES];
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } };
  const result = await lab.capability.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options, { handOff: false });
  assert.deepEqual(result, {
    updated: false,
    failed: true,
    warning: "Lab upg-all-fail's update couldn't bring your records along, so nothing changed: Lab upg-all-fail and its records are as they were. " +
      `The step that failed: copy Lab old items to Lab codes (${CODES.note}): Code: another record already has that, and each record's must be different. ` +
      "Press Ask the Builder in Lab upg-all-fail to finish the update. That's AI work, counted in Spending.",
    failure: { upgrade: "codes", note: CODES.note, step: 2, what: "copy Lab old items to Lab codes", why: "Code: another record already has that, and each record's must be different." }
  });
  assert.equal(turns.length, 0);
  assert.equal((await lab.knex("conversations").where({ workspace_id: lab.workspaceId, app_id: lab.app.id }).first("id")), undefined, "no chat made for it");
  assert.deepEqual(await lab.shown(), { forked: false, templateUpdate: true });
});

test("Has updates: an upgrade that fails leaves the app following its template, not a fork, with Has updates still on", async (context) => {
  const lab = await labHome(context, "upg-fail-follow", TAKES_OVER);
  await lab.add("lab_old_items", { title: "Jam" });
  await lab.add("lab_old_items", { title: "Jam" });
  lab.template.upgrades = [CODES];
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } };
  const { updated, failed } = await lab.capability.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  assert.deepEqual([updated, failed], [false, true]);
  assert.equal((await lab.appRow()).forked_at, null);
  assert.deepEqual(await lab.shown(), { forked: false, templateUpdate: true });
});

// A draft that doesn't pass its save check (here, a home screen the new version doesn't have): the person is warned in
// the check's words and the Builder takes over, as for an upgrade that fails; the app stays as it was, following its
// template, so Update is offered again.
const UNFIT_WHY = '"nowhere" must name one of the screens: main.';
const UNFIT = Object.freeze({ home: "nowhere", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } });

test("Has updates: an update that doesn't fit changes nothing, warns the person, and the Builder takes over in its chat", async (context) => {
  const turns = [];
  const connected = { ...NO_CONNECTED_APPS, builderTakesOver: async (options, turn) => turns.push(turn) };
  const lab = await labHome(context, "upg-unfit", { records: "real", extras: { inputs: { "mercbot.app-connected": connected } } });
  const before = await lab.appRow();
  lab.template.definition = UNFIT;
  const result = await lab.capability.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  const [main] = await lab.knex("bots").where({ workspace_id: lab.workspaceId }).select("id", "name");
  const chat = await lab.knex("conversations").where({ workspace_id: lab.workspaceId, app_id: lab.app.id }).first("id");
  assert.deepEqual(result, {
    updated: false,
    failed: true,
    warning: "Lab upg-unfit's update doesn't fit this home as it is, so nothing changed: Lab upg-unfit and its records are as they were. " +
      `What didn't fit: ${UNFIT_WHY} ` +
      "Mercbot, your Builder, is taking over in its chat for Lab upg-unfit: it explains what went wrong and finishes the update with you, " +
      "changing nothing until you say yes. That's AI work, counted in Spending.",
    builder: { id: String(main.id), name: "Mercbot", chatId: String(chat.id) }
  });
  assert.deepEqual(turns, [{
    chatId: String(chat.id),
    text: [
      "I pressed Update on Lab upg-unfit, and its template's new version doesn't fit this home as it is, so nothing changed: Lab upg-unfit is as it was, with its records, and still follows its template.",
      `What didn't fit: ${UNFIT_WHY}`,
      "Please explain what went wrong, in plain words. Then finish the update by hand: template_compare first, then, when I say yes, template_update, fixing what doesn't fit in its draft. Change nothing until I say yes."
    ].join("\n\n")
  }]);
  const after = await lab.appRow();
  assert.deepEqual([after.live_version_id, after.draft_version_id, after.template_version], [before.live_version_id, null, before.template_version]);
});

test("Has updates: an update that doesn't fit leaves the app following its template, not a fork, with Has updates still on", async (context) => {
  const lab = await labHome(context, "upg-unfit-follow", TAKES_OVER);
  lab.template.definition = UNFIT;
  const { updated, failed } = await lab.capability.takeTemplateUpdate(lab.app.slug, lab.ctx.actor, lab.options);
  assert.deepEqual([updated, failed], [false, true]);
  assert.equal((await lab.appRow()).forked_at, null);
  assert.deepEqual(await lab.shown(), { forked: false, templateUpdate: true });
});

test("the Builder's template_update, when an upgrade fails, says nothing changed and an app that followed its template still does", async (context) => {
  const lab = await labHome(context, "upg-tool-fail", { records: "real" });
  await lab.add("lab_old_items", { title: "Jam" });
  await lab.add("lab_old_items", { title: "Jam" });
  lab.template.upgrades = [CODES];
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } };
  const answer = await builderTools(lab, lab.options).templateUpdate.execute({ app: lab.app.slug }, {});
  assert.deepEqual([answer.status, answer.next], [
    "nothing changed: an upgrade failed",
    "Nothing changed: the app, its screens and its records are as they were. A failed update never makes an app a fork: " +
      "one that followed its template still does, and Has updates still offers it Update. Tell the person, in plain words, what failed and " +
      "why. Then, on their yes, bring it up by hand: app_data_upgrade with the steps that fit this home's records (dry_run " +
      "first, telling them its counts, then again without it), and template_update once the records no longer stop it; or, " +
      "if they'd rather, leave those records where they are and say so."
  ]);
  assert.deepEqual([(await lab.appRow()).forked_at, await lab.shown()], [null, { forked: false, templateUpdate: true }]);
});

test("the Builder's app_data_upgrade runs the steps on the app's tables, a dry run changing nothing, for owners and admins only", async (context) => {
  const lab = await labHome(context, "upg-tool", { records: "real" });
  await lab.add("lab_things", { name: "Milk" });
  await lab.add("lab_things", { name: "Rice" });
  const run = (call, input) => builderTools(lab, call).appDataUpgrade.execute(input, {});
  const steps = [{ fill: { table: "lab_things", field: "place", value: "Pantry" } }];
  const dry = await run(lab.options, { app: lab.app.slug, steps, dry_run: true });
  assert.deepEqual([dry.status, dry.dryRun, dry.steps], ["dry run: nothing changed", true, [{ fill: "Lab things: Place", filled: 2 }]]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.place), [null, null], "the dry run changed nothing");
  const done = await run(lab.options, { app: lab.app.slug, steps });
  assert.deepEqual([done.status, done.steps], ["done", [{ fill: "Lab things: Place", filled: 2 }]]);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => thing.place), ["Pantry", "Pantry"]);
  // Only the app's own tables.
  await lab.capability.registry.createTable(lab.ctx.actor, { key: "elsewhere", fields: [{ key: "name", type: "text" }] }, lab.options);
  const outside = await run(lab.options, { app: lab.app.slug, steps: [{ fill: { table: "elsewhere", field: "name", value: "x" } }] });
  assert.equal(outside.error, "These steps can't run on this home's tables: step 1: Elsewhere isn't one of Lab upg-tool's tables, so this can't change it.");
  // A member who can't manage the app is refused, dry run or not.
  const { options: asKim } = await memberKim(lab);
  const refused = await run(asKim, { app: lab.app.slug, steps, dry_run: true });
  assert.equal(refused.error, "Only the home's owners and admins can move an app's records: ask one of them to.");
});

// A table everyone shared becomes each person's own with an own step (the review's Q20, Journal's and Workouts'): the
// update gives the table its Whose field first, then, in its transaction, each record to the person of the home who made
// it, one made by a bot or a job to the person updating, and only then is the table personal.
const MINE = Object.freeze({ id: "mine", note: "Each thing is its maker's own.", steps: [{ own: { table: "lab_things" } }] });

/** The lab's next version, whose things are each person's own, and Kim, a member, beside Pat (`how`: labHome's). */
async function personalLab(context, slug, how = {}) {
  const lab = await labHome(context, slug, how);
  const { kimId, ctx: asKim } = await memberKim(lab);
  const release = () => {
    lab.template.tables = lab.template.tables.map((table) => (table.key === "lab_things" ? { ...table, personal: true } : table));
    lab.template.upgrades = [MINE];
  };
  const names = async (ctx) => (await lab.capability.gate.read(ctx, "lab_things", { page: { size: 50 } })).records.map((record) => record.id);
  return { ...lab, kimId, asKim, release, names };
}

test("an own step gives each record to the person who made it, one no person is recorded for to the person updating, and the table is theirs alone", async (context) => {
  const lab = await personalLab(context, "upg-own");
  const milk = await lab.add("lab_things", { name: "Milk" });
  const tea = await lab.capability.gate.create(lab.asKim, "lab_things", { name: "Tea" });
  // A job whose person has left the home records no person.
  const bread = await lab.capability.gate.create({ ...lab.ctx, actor: { type: "script", id: "1", name: "Tidy" }, person: null }, "lab_things", { name: "Bread" });
  assert.deepEqual((await lab.names(lab.asKim)).sort(), [milk.id, tea.id, bread.id].sort(), "everyone's before");
  lab.release();
  const { upgrades } = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(upgrades, [{ id: "mine", note: MINE.note, steps: [{ own: "Lab things", owned: 3, givenToYou: 1 }] }]);
  assert.deepEqual((await lab.names(lab.ctx)).sort(), [milk.id, bread.id].sort(), "Pat's own, and the job's");
  assert.deepEqual(await lab.names(lab.asKim), [tea.id], "Kim's own");
  const things = (await lab.capability.registry.loadTables(lab.options)).find((table) => table.key === "lab_things");
  assert.deepEqual(things.fields.filter((field) => field.key === "whose").map((field) => [field.label, field.type, field.options.owner]), [["Whose", "person", true]]);
  // A thing Kim adds now is hers, and the next update runs nothing again.
  const jam = await lab.capability.gate.create(lab.asKim, "lab_things", { name: "Jam" });
  assert.deepEqual((await lab.names(lab.asKim)).sort(), [tea.id, jam.id].sort());
  assert.deepEqual((await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug)).upgrades, []);
  const trail = await lab.knex("audit_events").where({ workspace_id: lab.workspaceId, table_id: things.id, action: "schema" }).whereRaw("changes \\? 'madePersonal'").select("changes");
  assert.deepEqual(trail.map((entry) => entry.changes.madePersonal.table), ["Lab things"], "in the home's Activity, once");
});

// A personal table's Whose field is in every read's filter, so it takes one of the shared table's indexed slots, which has
// its own database index (anyapi.js fieldStorage): the one an update adds, as the one an install makes. AnyAPI picks a
// field's slot once, when the field is added, before the own step makes it the owner.
test("the Whose field an update adds takes an indexed slot with its own index, as an install's does", async (context) => {
  const lab = await personalLab(context, "upg-own-index");
  lab.release();
  await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  const slotOf = async (tableKey) => {
    const table = (await lab.capability.registry.loadTables(lab.options)).find((entry) => !entry.obsolete && entry.key === tableKey);
    const whose = table.fields.find((field) => field.key === "whose");
    return (await lab.knex("any_field_configs as f")
      .join("any_resource_configs as r", "r.id", "f.resource_config_id")
      .where({ "r.tenant_id": `ws:${lab.workspaceId}`, "r.resource": table.id, "f.field_name": whose.id })
      .first("f.slot_column")).slot_column;
  };
  const indexes = (await lab.knex.raw("select indexdef from pg_indexes where tablename = 'any_records'")).rows.map((row) => row.indexdef);
  const updated = await slotOf("lab_things");
  assert.match(updated, /^indexed_string_\d+$/u, "the update's Whose field");
  assert.ok(indexes.some((index) => index.includes(`(tenant_id, resource, ${updated})`)), "its slot has its own index");
  await lab.capability.registry.createTable(lab.ctx.actor, { key: "lab_notes", personal: true, fields: [{ key: "text", type: "text" }] }, lab.options);
  assert.match(await slotOf("lab_notes"), /^indexed_string_\d+$/u, "an install's personal table's Whose field");
});

test("an own step gives a record a bot wrote for a person to that person, not to the person updating", async (context) => {
  const lab = await personalLab(context, "upg-own-bot");
  // Kim's bot, in Kim's chat, works with Kim's call: the record is hers, whoever runs the upgrade.
  const forKim = { options: lab.asKim.options, actor: { type: "bot", id: "1", name: "Helper" }, via: { kind: "chat", botId: "1" } };
  const bread = await lab.capability.gate.create(forKim, "lab_things", { name: "Bread" });
  const made = await lab.knex("audit_events").where({ workspace_id: lab.workspaceId, record_id: bread.id, action: "create" }).first("via");
  assert.deepEqual(made.via, { kind: "chat", botId: "1", person: lab.kimId });
  lab.release();
  const { upgrades } = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug);
  assert.deepEqual(upgrades, [{ id: "mine", note: MINE.note, steps: [{ own: "Lab things", owned: 1, givenToYou: 0 }] }]);
  assert.deepEqual(await lab.names(lab.asKim), [bread.id], "Kim's own");
  assert.deepEqual(await lab.names(lab.ctx), [], "not Pat's, who ran the upgrade");
});

test("a member's template_update through the Builder is refused, before anything changes, while it has upgrades to run", async (context) => {
  const lab = await labHome(context, "upg-member", { records: "real" });
  await lab.add("lab_things", { name: "Milk" });
  const { options: asKim } = await memberKim(lab);
  const before = await lab.appRow();
  lab.template.tables = lab.template.tables.map((table) => (table.key === "lab_things" ? { ...table, fields: [...table.fields, { key: "shelf", type: "text" }] } : table));
  lab.template.upgrades = [PLACES];
  const answer = await builderTools(lab, asKim).templateUpdate.execute({ app: lab.app.slug }, {});
  assert.deepEqual(answer, { error: "Lab upg-member's update moves the home's records, so only the home's owners and admins can update it: ask one of them to." });
  assert.deepEqual(await lab.appRow(), before);
  assert.deepEqual((await lab.rows("lab_things")).map((thing) => [thing.name, thing.place, Object.hasOwn(thing, "shelf")]), [["Milk", null, false]], "no field made, no record moved");
  await assert.rejects(
    lab.capability.updateFromTemplate({ options: asKim, actor: { type: "bot", id: "1", name: "Builder" }, via: { kind: "chat", botId: "1" } }, lab.app.slug),
    { statusCode: 403, code: "apps_upgrade_forbidden" }
  );
});

test("a member's template_update through the Builder goes through when it has no upgrades to run", async (context) => {
  const lab = await labHome(context, "upg-member-none", { records: "real" });
  const { options: asKim } = await memberKim(lab);
  lab.template.definition = { home: "main", screens: { main: { content: [{ type: "text", value: "Lab, improved" }] } } };
  const answer = await builderTools(lab, asKim).templateUpdate.execute({ app: lab.app.slug }, {});
  assert.deepEqual([answer.status, answer.upgrades], ["draft saved", []]);
});

test("an install onto a table everyone shared makes it each person's own, as its update would", async (context) => {
  const lab = await personalLab(context, "upg-own-install");
  const milk = await lab.add("lab_things", { name: "Milk" });
  const tea = await lab.capability.gate.create(lab.asKim, "lab_things", { name: "Tea" });
  lab.release();
  await lab.capability.installTemplate(lab.ctx, lab.template.key, { again: true });
  assert.deepEqual(await lab.names(lab.ctx), [milk.id]);
  assert.deepEqual(await lab.names(lab.asKim), [tea.id]);
});

test("an own step is refused, and nothing changes, while a stored total adds the table up onto one everyone shares", async (context) => {
  const lab = await personalLab(context, "upg-own-rollup");
  const veg = await lab.add("lab_groups", { name: "Veg" });
  const carrots = await lab.add("lab_things", { name: "Carrots", group: veg.id });
  await lab.capability.registry.addField(lab.ctx.actor, "lab_groups", { key: "things", type: "number", rollup: { from: "lab_things", link: "group", measure: "count" } }, lab.options);
  const before = await lab.appRow();
  lab.release();
  const error = await lab.capability.updateFromTemplate(lab.ctx, lab.app.slug).catch((thrown) => thrown);
  assert.equal(error.code, "apps_template_upgrade_failed");
  assert.equal(error.params.why, "Lab groups' Things adds up Lab things, a stored total everyone sees, so Lab things can't be each person's own: remove that roll-up first.");
  assert.deepEqual(await lab.appRow(), before);
  assert.deepEqual(await lab.names(lab.asKim), [carrots.id], "still everyone's");
  const things = (await lab.capability.registry.loadTables(lab.options)).find((table) => table.key === "lab_things");
  assert.deepEqual(things.fields.filter((field) => field.key === "whose").map((field) => [field.type, Boolean(field.options.owner)]), [["person", false]], "its Whose field made first, empty, for the next try");
});

// Installing a template whose table is each person's own onto one everyone shares (installing again, or a copy that
// shares) runs the own step over the whole home's records, as an update's upgrade does: only an owner or admin may, as
// for updates (D-169, amended 2026-12-02). A plain install, which moves nobody's records, stays any member's.
test("a member's template_install through the Builder is refused, before anything changes, when it would make the home's shared records each person's own", async (context) => {
  const lab = await personalLab(context, "upg-own-member-install", { records: "real" });
  const tea = await lab.capability.gate.create(lab.asKim, "lab_things", { name: "Tea" });
  const milk = await lab.add("lab_things", { name: "Milk" });
  lab.release();
  const answer = await builderTools(lab, lab.asKim.options).templateInstall.execute({ key: lab.template.key, again: true }, {});
  assert.deepEqual(answer, { error: `Installing ${lab.template.name} makes records everyone in the home shares each person's own, so only the home's owners and admins can install it here: ask one of them to.` });
  const apps = await lab.knex("apps").where({ workspace_id: lab.workspaceId }).count({ count: "*" }).first();
  assert.equal(Number(apps.count), 1, "no second app made");
  assert.deepEqual((await lab.names(lab.asKim)).sort(), [tea.id, milk.id].sort(), "still everyone's");
  const things = (await lab.capability.registry.loadTables(lab.options)).find((table) => table.key === "lab_things");
  assert.deepEqual(things.fields.filter((field) => field.key === "whose").length, 0, "no Whose field made");
  await assert.rejects(
    lab.capability.installTemplate({ options: lab.asKim.options, actor: { type: "bot", id: "1", name: "Builder" }, via: { kind: "chat", botId: "1" } }, lab.template.key, { again: true }),
    { statusCode: 403, code: "apps_upgrade_forbidden" }
  );
});

test("a member's template_install through the Builder of a new app goes through", async (context) => {
  const lab = await labHome(context, "upg-member-install", { records: "real" });
  const { options: asKim } = await memberKim(lab);
  const fresh = labTemplate("upg-member-install-new", lab.cleanup);
  fresh.tables = [{ key: "lab_fresh_things", personal: true, fields: [{ key: "name", type: "text", required: true }] }];
  const answer = await builderTools(lab, asKim).templateInstall.execute({ key: fresh.key }, {});
  assert.equal(answer.status, "draft saved", JSON.stringify(answer));
  // Each test's lab templates leave the catalogue with its cleanup: only this test's own are in it.
  assert.deepEqual(TEMPLATES.filter((entry) => entry.description === LAB_DESCRIPTION).map((entry) => entry.key), ["upg-member-install", "upg-member-install-new"]);
});

test("a fill so many days before another date counts a number past 36,500 as 36,500, either way, and an empty one as 0", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "upg-days", shared: withoutBots });
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const table = { key: "upg_contracts", fields: [{ key: "name", type: "text" }, { key: "ends", type: "date" }, { key: "notice", type: "number" }, { key: "notice_on", type: "date" }] };
  const made = await home.apps.registry.createTable(ctx.actor, table, home.options);
  const id = (key) => made.fields.find((field) => field.key === key).id;
  for (const [name, notice] of [["Far back", 99999], ["Far ahead", -99999], ["None", null], ["Week", 7]]) {
    await home.apps.gate.create(ctx, "upg_contracts", { name, ends: "2030-06-15", notice });
  }
  const { steps } = await home.apps.gate.upgrade(ctx, [{ fill: { table: "upg_contracts", field: "notice_on", from: "ends", daysBefore: "notice" } }]);
  assert.deepEqual(steps, [{ fill: "Upg contracts: Notice on", filled: 4 }]);
  const { records } = await home.apps.gate.read(ctx, "upg_contracts", { sort: [{ field: id("name") }] });
  const shiftedBy = (days) => new Date(Date.parse("2030-06-15T00:00:00Z") - days * 86_400_000).toISOString().slice(0, 10);
  assert.deepEqual(records.map((record) => [record[id("name")], record[id("notice_on")]]), [
    ["Far ahead", shiftedBy(-36500)],
    ["Far back", shiftedBy(36500)],
    ["None", "2030-06-15"],
    ["Week", "2030-06-08"]
  ]);
});
