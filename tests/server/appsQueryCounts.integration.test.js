import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { appsHome, appsParts, holdRegistryClock } from "../support/appsHome.mjs";
import { plansDuring, queriesAndAnswer, queriesDuring } from "../support/queryCount.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { newId } from "../../packages/apps/src/server/registry.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWebAccess } from "../../packages/apps/src/server/webAccess.js";

// The apps' lists and batches cost what the rows they handle cost, never one statement per app, script or record: each
// is counted at a few rows and at as many as a home really holds, and the counts are the same.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const DEALS = {
  key: "deals",
  fields: [{ key: "title", type: "text", required: true }, { key: "amount", type: "money" }, { key: "contact", type: "link", target: "contacts" }]
};

/**
 * A home with the apps' parts on its handles, whose registry never refreshes its cached tables (only the work's own
 * statements are counted), Contacts and Deals, and its own scripts (the Logic and Scripts tabs). `lookUpRules` stands
 * for reading the table's rules, a statement as scripts' is.
 */
async function home(context, slug) {
  const started = await appsHome(context, { slug });
  const lookUpRules = () => started.knex.raw("select 1");
  const parts = appsParts(started, {
    trustMs: Infinity,
    beforeSave: async (_ctx, _table, _action, values) => (await lookUpRules(), values),
    beforeSaveEach: async () => (await lookUpRules(), { apply: async (values) => values, flush: async () => {} })
  });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  const web = createWebAccess({ resources, env: { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") } });
  const scripts = createScripts({ roleOf, resources, repository, systemContext, notices: started.notices, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), web });
  context.after(() => scripts.close());
  const person = { type: "person", id: started.userId, name: "Pat" };
  await registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text", required: true }] }, started.options);
  const deals = await registry.createTable(person, DEALS, started.options);
  return { ...started, ...parts, scripts, person, deals, field: (key) => deals.fields.find((entry) => entry.key === key).id };
}

test("the home's apps, the tables they use and a field's uses read the same statements for 3 apps as for 40", async (context) => {
  const h = await home(context, "apps-counts-list");
  const { apps, person, options } = h;
  const screen = { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Title", value: "=row.title" }], empty: "Nothing here yet." }] };
  const addApps = async (from, to) => {
    for (let index = from; index < to; index += 1) {
      const app = await apps.createApp(person, { name: `Deals ${String(index).padStart(2, "0")}` }, options);
      assert.deepEqual((await apps.saveDraft(person, app.slug, { home: "main", screens: { main: screen } }, "", options)).errors, []);
    }
  };
  const count = async () => ({
    list: await queriesDuring(h.knex, () => apps.list({}, options)),
    tablesUsed: await queriesDuring(h.knex, () => apps.tablesUsed({}, options)),
    fieldImpact: await queriesDuring(h.knex, () => apps.fieldImpact(h.field("title"), options))
  });

  await addApps(0, 3);
  const few = await count();
  await addApps(3, 40);
  const many = await count();
  assert.deepEqual(many, few);
  assert.deepEqual(few, { list: 2, tablesUsed: 2, fieldImpact: 4 });
  // And each read covered every app.
  assert.equal((await apps.list({}, options)).apps.length, 40);
  assert.equal((await apps.tablesUsed({}, options)).get(h.deals.id).length, 40);
  assert.equal((await apps.fieldImpact(h.field("title"), options)).uses.length, 40);
});

test("changing 10 records and 200 sends the same statements, each change written with its own audit entry", async (context) => {
  const h = await home(context, "apps-counts-change");
  const { gate, person, knex, workspaceId } = h;
  const ctx = h.ctx(person, { kind: "import", file: "deals.csv" });
  for (const name of ["Ana", "Ben"]) await gate.create(ctx, "contacts", { name });
  const title = h.field("title");
  const amount = h.field("amount");
  const contact = h.field("contact");
  const sheet = Array.from({ length: 220 }, (_, index) => ({ [title]: `Deal ${String(index).padStart(3, "0")}`, [amount]: "1" }));
  assert.deepEqual(await gate.importRecords(ctx, "deals", sheet), { imported: 220, errors: [] });
  const ids = [];
  for (const number of [1, 2]) {
    const { records } = await gate.read(ctx, "deals", { sort: [{ field: title }], page: { size: 200, number } });
    ids.push(...records.map((record) => record.id));
  }
  // Every fifth row marks its record obsolete; the rest change its amount and link it to a contact by name.
  const rows = (from, size) => ids.slice(from, from + size).map((id, index) => (index % 5 === 4
    ? { id, obsolete: true }
    : { id, values: { [amount]: "12.50", [contact]: index % 2 ? "Ana" : "Ben" } }));
  const change = async (from, size) => {
    const { answer: result, queries: sent } = await queriesAndAnswer(knex, () => gate.changeRecords(ctx, "deals", rows(from, size)));
    assert.deepEqual(result, { changed: size * 0.8, obsolete: size * 0.2, errors: [] });
    return sent;
  };
  const checkFew = await queriesDuring(knex, () => gate.changeRecords(ctx, "deals", rows(0, 10), { dryRun: true }));
  const checkMany = await queriesDuring(knex, () => gate.changeRecords(ctx, "deals", rows(10, 200), { dryRun: true }));
  assert.equal(checkMany, checkFew, `a 200-row check took ${checkMany} statements, a 10-row one ${checkFew}`);
  const few = await change(0, 10);
  const many = await change(10, 200);
  assert.equal(many, few, `200 changes took ${many} statements, 10 took ${few}`);

  const changed = await gate.get(ctx, "deals", ids[11]);
  assert.deepEqual([changed[amount], changed[contact].label, changed.obsolete], [1250, "Ana", false]);
  assert.equal((await gate.get(ctx, "deals", ids[14])).obsolete, true);
  const audits = await knex("audit_events").where({ workspace_id: workspaceId, table_id: h.deals.id }).whereIn("action", ["update", "obsolete"]);
  assert.equal(audits.length, 210, "each change its own entry");
  const entry = audits.find((audit) => audit.record_id === ids[11] && audit.action === "update");
  assert.deepEqual(entry.changes[amount], [100, 1250]);
  assert.deepEqual(entry.via, { kind: "import", file: "deals.csv" });
});

test("a bulk change keeps a unique value to one live record, checked as the changes will be once in", async (context) => {
  const h = await home(context, "apps-counts-unique");
  const { gate, registry, person, options } = h;
  const ctx = h.ctx(person, { kind: "import", file: "dishes.csv" });
  const dishes = await registry.createTable(person, { key: "dishes", fields: [{ key: "name", type: "text", unique: true }, { key: "note", type: "text" }] }, options);
  const [name, note] = ["name", "note"].map((key) => dishes.fields.find((field) => field.key === key).id);
  const made = [];
  for (const dish of ["Soup", "Stew", "Pie", "Tart"]) made.push((await gate.create(ctx, "dishes", { [name]: dish })).id);
  const [soup, stew, pie, tart] = made;
  const change = (rows) => gate.changeRecords(ctx, "dishes", rows);
  const taken = "Name: another record already has that, and each record's must be different.";

  // A record keeping its own value passes; one taking another's (whatever its case) is refused, and nothing is written.
  const refused = await change([
    { id: soup, values: { [name]: "Soup", [note]: "Hot" } },
    { id: stew, values: { [name]: "pie" } },
    { id: pie, values: { [note]: "Sweet" } },
    { id: tart, values: { [name]: "Cake" } }
  ]);
  assert.deepEqual(refused, { changed: 0, obsolete: 0, checked: 0, errors: [{ row: 3, message: taken }] });
  // Two rows giving one value: the second is refused.
  assert.deepEqual((await change([{ id: pie, values: { [name]: "Flan" } }, { id: tart, values: { [name]: "flan" } }])).errors, [{ row: 3, message: taken }]);
  // A value another row frees is free.
  assert.deepEqual(await change([{ id: soup, values: { [name]: "Broth" } }, { id: stew, values: { [name]: "Soup" } }]), { changed: 2, obsolete: 0, errors: [] });
  const names = await Promise.all([soup, stew, pie, tart].map(async (id) => (await gate.get(ctx, "dishes", id))[name]));
  assert.deepEqual(names, ["Broth", "Soup", "Pie", "Tart"]);
});

/** `count` live scripts of the app, keyed from `from` on, each with `runs` runs, as saving and running them leave them. */
async function seedScripts(h, appId, count, { from = 0, runs = 3 } = {}) {
  const scripts = Array.from({ length: count }, (_, index) => ({
    id: newId("s"), workspace_id: h.workspaceId, app_id: appId, key: `s${String(from + index).padStart(3, "0")}`, summary: `Script ${from + index}`,
    code: "async function main() { return 1 }", created_by: JSON.stringify({ type: "person", id: h.userId }), kind: "action"
  }));
  if (!scripts.length) return;
  await h.knex("app_scripts").insert(scripts);
  await h.knex("app_script_runs").insert(scripts.flatMap((script) => Array.from({ length: runs }, () => ({
    workspace_id: h.workspaceId, script_id: script.id, ok: true
  }))));
}

test("an app's Logic tab reads the same statements for 2 scripts as for 40", async (context) => {
  const h = await home(context, "apps-counts-logic");
  const app = await h.apps.createApp(h.person, { name: "Deals" }, h.options);
  await seedScripts(h, app.id, 2);
  await h.registry.loadTables(h.options); // the home's tables, cached since
  const few = await queriesDuring(h.knex, () => h.scripts.list(app.slug, {}, h.options));
  await seedScripts(h, app.id, 38, { from: 2 });
  const many = await queriesDuring(h.knex, () => h.scripts.list(app.slug, {}, h.options));
  assert.equal(many, few);
  const listed = (await h.scripts.list(app.slug, {}, h.options)).scripts;
  assert.deepEqual([listed.length, listed[39].runs.length], [40, 3]);
});

test("the home's Scripts tab reads the same statements for 2 apps' scripts as for 20 apps'", async (context) => {
  const h = await home(context, "apps-counts-overview");
  const addApps = async (from, to) => {
    for (let index = from; index < to; index += 1) {
      const app = await h.apps.createApp(h.person, { name: `App ${String(index).padStart(2, "0")}` }, h.options);
      await seedScripts(h, app.id, 4);
    }
  };
  await addApps(0, 2);
  await h.registry.loadTables(h.options); // the home's tables, cached since
  const few = await queriesDuring(h.knex, () => h.scripts.overview({}, h.options));
  await addApps(2, 20);
  const many = await queriesDuring(h.knex, () => h.scripts.overview({}, h.options));
  assert.equal(many, few);
  assert.equal((await h.scripts.overview({}, h.options)).length, 80);
});

test("the home's Scripts tab never reads a removed app's scripts or their runs", async (context) => {
  const h = await home(context, "apps-counts-removed");
  const kept = await h.apps.createApp(h.person, { name: "Kept" }, h.options);
  await seedScripts(h, kept.id, 3);
  for (let index = 0; index < 10; index += 1) {
    const removed = await h.apps.createApp(h.person, { name: `Removed ${index}` }, h.options);
    await seedScripts(h, removed.id, 4);
    await h.knex("apps").where({ id: removed.id }).update({ retired_at: h.knex.fn.now() });
  }
  await h.registry.loadTables(h.options); // the home's tables, cached since
  let listed = null;
  const plans = await plansDuring(h.knex, async () => {
    listed = await h.scripts.overview({}, h.options);
  });
  assert.equal(listed.length, 3);
  // Each read of scripts or their runs answers the kept app's alone: 3 scripts, and their 3 newest runs.
  const answered = plans.filter(({ sql }) => /"app_script/u.test(sql)).map(({ plan }) => plan["Actual Rows"]);
  assert.deepEqual(answered, [3, 3]);
});

test("the home's Data tab counts 4 tables' records and 30 tables' with the same statements, each its live and own ones", async (context) => {
  // The registry's cache clock held, so a refresh of the home's tables never lands in one count and not another.
  holdRegistryClock(context);
  const h = await appsHome(context, { slug: "apps-counts-tables" });
  const ben = String((await h.knex("users").orderBy("id").offset(1).first()).id);
  await h.knex("workspace_memberships").insert([
    { workspace_id: h.workspaceId, user_id: h.userId, role_sid: "owner", status: "active" },
    { workspace_id: h.workspaceId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  // The server's own parts, as the route uses them.
  const { registry, gate } = h.apps;
  const pat = h.ctx({ type: "person", id: h.userId, name: "Pat" });
  const benCtx = { options: h.memberOptions(ben, h.workspace), actor: { type: "person", id: ben, name: "Ben" }, via: { kind: "data" } };
  // Each table holds its number's remainder by 4 of records, the last one obsolete; a personal table holds 2 of Pat's
  // and 1 of Ben's.
  const addTables = async (from, to) => {
    for (let index = from; index < to; index += 1) {
      const key = `t${String(index).padStart(2, "0")}`;
      await registry.createTable(pat.actor, { key, fields: [{ key: "name", type: "text" }] }, h.options);
      let last = null;
      for (let number = 0; number < index % 4; number += 1) last = await gate.create(pat, key, { name: `${number}` });
      if (last) await gate.markObsolete(pat, key, last.id);
    }
  };
  await registry.createTable(pat.actor, { key: "mine", personal: true, fields: [{ key: "name", type: "text" }] }, h.options);
  for (const [ctx, name] of [[pat, "a"], [pat, "b"], [benCtx, "c"]]) await gate.create(ctx, "mine", { name });
  const call = h.browser({ member: { userId: h.userId, workspace: h.workspace } });
  const tables = async () => {
    let answer = null;
    const sent = await queriesDuring(h.knex, async () => (answer = await call("GET", `/api/w/${h.workspace.slug}/app-data/tables`)));
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return { counts: Object.fromEntries(answer.body.tables.map((table) => [table.key, table.count])), sent };
  };

  await addTables(0, 3);
  await tables(); // the home's tables, cached since
  const few = await tables();
  assert.deepEqual(few.counts, { mine: 2, t00: 0, t01: 0, t02: 1 });
  await addTables(3, 29);
  await tables();
  const many = await tables();
  assert.equal(Object.keys(many.counts).length, 30);
  assert.deepEqual([many.counts.mine, many.counts.t02, many.counts.t27, many.counts.t28], [2, 1, 2, 0]);
  assert.equal(many.sent, few.sent, `30 tables took ${many.sent} statements, 4 took ${few.sent}`);
  assert.equal(few.sent, 5, "one of them the count of every table");
});
