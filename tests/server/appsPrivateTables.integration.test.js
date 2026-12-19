import assert from "node:assert/strict";
import { Readable } from "node:stream";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { buildAppTools } from "../../packages/bots/src/server/appTools.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";

// Private tables (D-138), on the test database: owners and admins choose who may read and who may change a table's
// records, and every way in keeps to it, for a member who isn't allowed, a named person and an admin: the data gate's
// reads and writes (the Data tab, its search and export, bots), a screen's list, a script, a job as its person, links,
// related records and roll-ups, and a bot's table list and reads as the person it helps; a public app's visitors keep to its visitor access. The check costs the same however
// many tables are private.

/** The home's first person made one of its owners, who choose who may read and change a table. */
const ownerIn = (home) => home.knex("workspace_memberships")
  .insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" })
  .onConflict(["workspace_id", "user_id"])
  .merge();

/** A new person called `name` in the home as `role`, gone when the test ends: their id. */
async function personIn(home, cleanup, name, role) {
  const { knex } = home;
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const id = String((await knex("users").insert({
    auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, username: `${name}${stamp}`, display_name: name
  }).returning("id"))[0].id);
  cleanup.after(() => knex("users").where({ id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: id, role_sid: role, status: "active" });
  return id;
}

test("a private table's records reach only whom its owners chose, every way in", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-private" });
  const { knex, userId, workspaceId, workspace, options } = home;
  await ownerIn(home);
  const kim = await personIn(home, cleanup, "Kim", "member");
  const ann = await personIn(home, cleanup, "Ann", "member");
  const lee = await personIn(home, cleanup, "Lee", "admin");
  let scripts = null;
  const { resources, repository, registry, gate, apps, practices, systemContext, roleOf } = appsParts(home, {
    context,
    rules: () => scripts
  });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const runtime = createRuntime({ apps, gate, scripts, practices });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const as = (id, name, role) => ({ options: home.memberOptions(id, workspace, { role, permissions: [] }), actor: { type: "person", id, name }, via: { kind: "data" } });
  const ctxOf = { owner: home.ctx(owner), kim: as(kim, "Kim", "member"), ann: as(ann, "Ann", "member"), lee: as(lee, "Lee", "admin") };
  const code = async (work) => (await work.catch((error) => error)).code;

  await registry.createTable(owner, { key: "staff", fields: [{ key: "name", type: "text" }] }, options);
  await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "amount", type: "money" }, { key: "staff", type: "link", target: "staff" }] }, options);
  await registry.addField(owner, "staff", { key: "pay", type: "money", rollup: { from: "salaries", link: "staff", measure: "sum", field: "amount" } }, options);
  const sam = await gate.create(ctxOf.owner, "staff", { name: "Sam" });
  const pay = await gate.create(ctxOf.owner, "salaries", { label: "Sam's pay", amount: 500000, staff: sam.id });
  const ids = Object.fromEntries((await registry.loadTables(options)).flatMap((table) => table.fields.map((field) => [`${table.key}.${field.key}`, field.id])));

  const refusal = "Salaries is private: only owners, admins and 1 person can see its records.";

  await context.test("changing a private table needs no less than reading it, and its named people must be named", async () => {
    assert.equal(await code(registry.chooseAccess(owner, "salaries", { read: "managers", change: "people", people: [ann] }, options)), "apps_table_access_wider_change");
    assert.equal(await code(registry.chooseAccess(owner, "salaries", { read: "people", change: "managers" }, options)), "apps_table_access_people_missing");
    await registry.chooseAccess(owner, "salaries", { read: "people", change: "managers", people: [ann] }, options);
  });

  await context.test("the gate refuses a member not chosen, lets a named person read but not change, and an admin do both", async () => {
    assert.equal(await code(gate.read(ctxOf.kim, "salaries", {})), "apps_table_private");
    assert.equal(await code(gate.get(ctxOf.kim, "salaries", pay.id)), "apps_table_private");
    assert.equal(await code(gate.totals(ctxOf.kim, "salaries", { groupBy: ids["salaries.staff"] })), "apps_table_private");
    assert.equal(await code(gate.create(ctxOf.kim, "salaries", { label: "x" })), "apps_table_private");
    assert.equal((await gate.read(ctxOf.ann, "salaries", {})).records.length, 1, "Ann is named");
    assert.equal(await code(gate.update(ctxOf.ann, "salaries", pay.id, { amount: 1 })), "apps_table_private", "but only owners and admins change it");
    await gate.update(ctxOf.lee, "salaries", pay.id, { amount: 600000 });
    assert.equal(await code(gate.importRecords(ctxOf.ann, "salaries", [{ [ids["salaries.label"]]: "y" }])), "apps_table_private");
  });

  await context.test("links, related records and roll-ups into a private table show its records only to whom may read them", async () => {
    const kimSees = await gate.get(ctxOf.kim, "staff", sam.id);
    assert.equal(kimSees[ids["staff.pay"]], null, "a total of what Kim can't see isn't Kim's");
    assert.equal((await gate.get(ctxOf.ann, "staff", sam.id))[ids["staff.pay"]], 600000);
    assert.deepEqual((await gate.related(ctxOf.kim, "staff", sam.id)).map((group) => group.table.key), [], "its records linking to Sam stay out of sight");
    assert.deepEqual((await gate.related(ctxOf.ann, "staff", sam.id)).map((group) => group.table.key), ["salaries"]);
    await registry.createTable(owner, { key: "reviews", fields: [{ key: "text", type: "text" }, { key: "pay", type: "link", target: "salaries" }] }, options);
    const review = await gate.create(ctxOf.owner, "reviews", { text: "Fine", pay: pay.id });
    const reviewPay = (await registry.loadTables(options)).find((table) => table.key === "reviews").fields.find((field) => field.key === "pay").id;
    assert.deepEqual((await gate.get(ctxOf.kim, "reviews", review.id))[reviewPay], { id: pay.id, label: null }, "a link into it shows its number only");
    assert.equal((await gate.get(ctxOf.ann, "reviews", review.id))[reviewPay].label, "Sam's pay");
  });

  await context.test("a roll-up over a private table can't be filtered, sorted or totalled by someone who can't read it", async () => {
    const payOver = (amount) => ({ plan: { kind: "compare", op: ">", field: { name: ids["staff.pay"], lower: false }, value: String(amount) }, variables: {}, values: {} });
    assert.equal(await code(gate.read(ctxOf.kim, "staff", { where: payOver(550000) })), "apps_table_private", "a filter on it would tell what Sam is paid");
    assert.equal(await code(gate.read(ctxOf.kim, "staff", { sort: [{ field: ids["staff.pay"], desc: true }] })), "apps_table_private");
    assert.equal(await code(gate.totals(ctxOf.kim, "staff", { groupBy: ids["staff.name"], measure: "sum", field: ids["staff.pay"] })), "apps_table_private");
    assert.equal(await code(gate.grandTotal(ctxOf.kim, "staff", { where: payOver(0) })), "apps_table_private");
    assert.equal(await code(gate.every(ctxOf.kim, "staff", { where: payOver(0), groupBy: ids["staff.name"], date: ids["staff.name"] })), "apps_table_private");
    assert.equal((await gate.read(ctxOf.ann, "staff", { where: payOver(550000) })).records.length, 1, "Ann, who may read it, filters by it");
    assert.equal((await gate.read(ctxOf.kim, "staff", {})).records.length, 1, "Kim still lists the staff");
    // A calculated field worked out from it is as hidden as it is.
    const payInUnits = (await registry.addField(owner, "staff", { key: "pay_units", type: "number", formula: "=pay / 100.0" }, options)).id;
    assert.equal((await gate.get(ctxOf.kim, "staff", sam.id))[payInUnits], null, "Kim reads no value worked out from Sam's pay");
    assert.equal((await gate.get(ctxOf.ann, "staff", sam.id))[payInUnits], 6000);
    assert.equal(await code(gate.totals(ctxOf.kim, "staff", { groupBy: ids["staff.name"], measure: "sum", field: payInUnits })), "apps_table_private");
  });

  await context.test("the home's Activity shows a private table's changes without what they held to a member not chosen", async () => {
    const salaries = (await registry.loadTables(options)).find((table) => table.key === "salaries").id;
    const changesOf = async (who) => (await gate.activity(who, { table: salaries })).filter((entry) => entry.recordId === String(pay.id)).map((entry) => entry.changes);
    const kimSees = await changesOf(ctxOf.kim);
    assert.equal(kimSees.length, 2, "Kim sees that the record was made and changed");
    assert.deepEqual(kimSees, [null, null], "but none of its values");
    assert.deepEqual((await changesOf(ctxOf.ann)).map((changes) => changes?.[ids["salaries.amount"]]), [[500000, 600000], [null, 500000]], "Ann, named, sees them");
  });

  await context.test("a bot works as the person it helps: its table list leaves the table out, and its reads are refused", async () => {
    const botFor = (id, role) => buildAppTools({
      apps: { registry, gate, catalog: createTableCatalog({ registry, gate }) }, directory: { findBot: async () => ({ name: "Otto" }) }, call: home.memberOptions(id, workspace, { role, permissions: [] }),
      botId: "1", chatBotId: null, userId: id, isBuilder: false, after: [], attempted: [], via: null
    });
    const tablesOf = async (id, role) => (await botFor(id, role).dataTables.execute({}, {})).tables.map((table) => table.table).sort();
    assert.deepEqual(await tablesOf(kim, "member"), ["reviews", "staff"], "Kim's bot doesn't list it");
    assert.deepEqual(await tablesOf(ann, "member"), ["reviews", "salaries", "staff"], "Ann's bot does");
    assert.deepEqual(await botFor(kim, "member").dataQuery.execute({ table: "salaries" }, {}), { error: refusal });
    assert.equal((await botFor(ann, "member").dataQuery.execute({ table: "salaries" }, {})).total, 1);
  });

  let appId = null;
  await context.test("a screen's list and a button's script reach it only for whom may read it", async () => {
    await apps.createApp(owner, { name: "Payroll" }, options);
    assert.deepEqual((await scripts.save(owner, "payroll", {
      key: "count_pay", kind: "action", summary: "Counts the pay records", code: "async function main() { return { notify: String((await records.list('salaries')).length) } }",
      tests: [{ name: "t", input: {}, records: { salaries: [{ label: "a" }] }, expect: { notify: "1" } }]
    }, options)).errors, []);
    const definition = { home: "pay", screens: { pay: { data: { all: { from: "salaries" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Label", value: "=row.label" }], empty: "Nothing here yet." }] } } };
    assert.deepEqual((await apps.saveDraft(owner, "payroll", definition, "", options)).errors, []);
    await apps.publish(owner, "payroll", {}, options);
    appId = (await apps.find("payroll", options)).id;
    const list = (who) => runtime.query(who, { slug: appId, version: "live", screen: "pay", query: "all" });
    assert.equal(await code(list(ctxOf.kim)), "apps_table_private");
    assert.equal((await list(ctxOf.ann)).records.length, 1);
    const press = (id, role) => scripts.runNamed("action", appId, "count_pay", {}, { kind: "button" }, null, home.memberOptions(id, workspace, { role, permissions: [] }));
    await assert.rejects(press(kim, "member"), { message: `Something went wrong in “Counts the pay records”: ${refusal}` });
    assert.equal((await press(ann, "member")).notify, "1");
  });

  await context.test("a job reaches it as its person; with none (they left), it doesn't", async () => {
    const job = `async function main() { return (await records.list('salaries')).length }`;
    assert.deepEqual((await scripts.save(owner, "payroll", {
      key: "nightly_pay", kind: "job", summary: "Reads pay", settings: { every: "day", at: "02:00" }, code: job,
      tests: [{ name: "t", input: {}, records: { salaries: [] }, expect: 0 }]
    }, options)).errors, []);
    await apps.publish(owner, "payroll", {}, options);
    const runJob = async (person) => {
      await knex("app_scripts").where({ key: "nightly_pay", draft: false }).update({ runs_as_user_id: person, next_run_at: new Date(Date.now() - 1000) });
      await scripts.runDue({ matchChanges: async () => [] });
      return (await knex("app_script_runs").join("app_scripts", "app_scripts.id", "app_script_runs.script_id").where({ "app_scripts.key": "nightly_pay" }).orderBy("app_script_runs.id", "desc").first("app_script_runs.ok", "app_script_runs.error"));
    };
    const refused = { ok: false, error: `Error: ${refusal}` };
    assert.deepEqual(await runJob(ann), { ok: true, error: null }, "as Ann, it reads");
    assert.deepEqual(await runJob(kim), refused, "as Kim, it's refused");
    assert.deepEqual(await runJob(null), refused, "with no person, it's refused");
  });

  await context.test("a public app's visitors keep to its visitor access", async () => {
    const visitor = { signedIn: false, email: "" };
    const publicRule = { public: { tables: { salaries: { can: ["list"], rows: "all", read: ["label"] } } } };
    const visitorCtx = { workspaceId, actor: { type: "visitor", id: null, name: "Public" }, via: { kind: "public" }, visitor, access: compile(publicRule, await registry.loadTables(options), visitor), options: home.job };
    assert.equal((await gate.read(visitorCtx, "salaries", {})).records.length, 1);
  });

  await context.test("the check costs the same with 1 private table or 50", async () => {
    const once = async () => queriesDuring(knex, () => gate.read({ ...ctxOf.ann }, "salaries", { page: { size: 10 } }));
    const withOne = await once();
    for (let index = 0; index < 49; index += 1) {
      await registry.createTable(owner, { key: `vault_${index}`, fields: [{ key: "name", type: "text" }] }, options);
      await registry.chooseAccess(owner, `vault_${index}`, { read: "managers", change: "managers" }, options);
    }
    await registry.loadTables(options);
    assert.equal(await once(), withOne, "the same reads with 50 private tables");
  });
});

// A table the person a bot helps can't open is named to it as closed to them (D-138, amended 2026-12-18), with whom it's
// kept for, so the bot says so and suggests asking the home's owner instead of offering to make it again ("The bills are
// private to the home's owners and admins. Ask Tony."): a shared table closed to them is never one to add.
test("a member's bot lists a shared table only owners and admins may open as closed to them, and never as one to add", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-private-closed" });
  const { userId, workspace, options } = home;
  await ownerIn(home);
  const kim = await personIn(home, cleanup, "Kim", "member");
  const { registry, gate } = appsParts(home, { context });
  const catalog = createTableCatalog({ registry, gate });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await catalog.ensureTable(home.ctx(owner), "organisations");
  await registry.chooseAccess(owner, "organisations", { read: "managers", change: "managers" }, options);
  const tools = buildAppTools({
    apps: { registry, gate, catalog }, directory: { findBot: async () => ({ name: "Otto" }) }, call: home.memberOptions(kim, workspace, { role: "member", permissions: [] }),
    botId: "1", chatBotId: null, userId: kim, isBuilder: false, after: [], attempted: [], via: null
  });
  const listed = await tools.dataTables.execute({}, {});
  assert.deepEqual(listed.tables, []);
  assert.deepEqual(listed.closed, [{
    table: "organisations",
    label: "Organisations",
    note: "Private to the home's owners and admins, so the person you work for may not open it: say so, and suggest they ask the home's owner (or an admin) for access. Never make another table for it."
  }]);
  assert.deepEqual(listed.sharedTablesToAdd.map((entry) => entry.table), catalog.entries().map((entry) => entry.key).filter((key) => key !== "organisations"));
});

test("a job watching a private table hears its changes as its person, who may read them", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-private-watch" });
  const { knex, userId, options } = home;
  await ownerIn(home);
  let scripts = null;
  const parts = appsParts(home, { context, rules: () => scripts });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }) });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "salaries", fields: [{ key: "label", type: "text" }, { key: "seen", type: "yesno" }] }, options);
  await registry.chooseAccess(owner, "salaries", { read: "managers", change: "managers" }, options);
  await apps.createApp(owner, { name: "Payroll" }, options);
  const code = `async function main(input) {
    for (const change of input.changes) await records.update("salaries", change.record.id, { seen: true });
    return input.changes.length;
  }`;
  const settings = { watch: { table: "salaries", on: "create" } };
  const saved = await scripts.save(owner, "payroll", { key: "mark_seen", kind: "job", summary: "Marks new pay seen", code, settings, tests: [{ name: "none", input: { changes: [] }, expect: 0 }] }, options);
  assert.deepEqual(saved.errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "payroll", {}, options);
  const pay = await gate.create(home.ctx(owner), "salaries", { label: "Sam's pay" });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  const seen = (await registry.loadTables(options)).find((table) => table.key === "salaries").fields.find((field) => field.key === "seen").id;
  assert.equal((await gate.get(home.ctx(owner), "salaries", pay.id))[seen], true, "the job, as Pat, heard the new pay and marked it");
});

// A record's file comes through its route (D-130): the whole upload is read and checked as a picture or video before
// the gate sets it, so whether the person may change the table is asked first, and a member who can't is refused before
// any of what they send is read.
test("a member not chosen to change a private table who sends a record's file is refused before any of it is read", async (context) => {
  const cleanup = cleanupStack(context);
  const reads = [];
  // The multipart reader, as JSKIT's would answer: a scanned contract's bytes, each read noted.
  const uploads = {
    readSingleMultipartFile: async () => {
      reads.push("read");
      return { fileName: "lease.pdf", mimeType: "application/pdf", stream: Readable.from([Buffer.from("%PDF-1.7")]) };
    }
  };
  const home = await appsHome(cleanup, { slug: "apps-private-upload", extras: { inputs: { "runtime.uploads": uploads } } });
  const { workspace, userId, options } = home;
  await ownerIn(home);
  const kim = await personIn(home, cleanup, "Kim", "member");
  // The files feature's reader, plugged in as the server's is: it would read every byte sent.
  home.apps.useRecordFiles({ limit: 25 * 1024 * 1024, receive: async () => reads.push("received") });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const { registry, gate } = home.apps;
  await registry.createTable(owner, { key: "contracts", fields: [{ key: "label", type: "text" }, { key: "scan", type: "file" }] }, options);
  await registry.chooseAccess(owner, "contracts", { read: "everyone", change: "managers" }, options);
  const contract = await gate.create(home.ctx(owner), "contracts", { label: "Lease" });
  const asKim = home.browser({ member: { userId: kim, workspace, role: "member", permissions: [] } });
  const refused = await asKim("POST", `/api/w/${workspace.slug}/app-data/tables/contracts/records/${contract.id}/files/scan`);
  assert.deepEqual([refused.status, refused.body?.code], [403, "apps_table_private"]);
  assert.equal(refused.body.error, "Contracts is private: only owners and admins can change its records.");
  assert.deepEqual(reads, [], "nothing Kim sent was read");
});
