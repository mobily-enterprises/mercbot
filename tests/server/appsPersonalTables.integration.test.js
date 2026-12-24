import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { CALENDAR_PROVIDERS, LINKED } from "../../packages/apps/src/server/calendarSync.js";
import { CONTACT_PROVIDERS, LINKED_BOOKS } from "../../packages/apps/src/server/contactsSync.js";

// Personal tables (D-145): a table made "each person's own" keeps every record its person's. The data gate sets whose it
// is from who is acting, never from what's sent, and every read, total, link and change reaches only the acting person's
// records, in the query. A button's script acts for the person pressing; a job works for everyone and names whose each
// record is. Visitors never reach one, and no stored roll-up adds one up onto a shared table. Each test tries to break one.

/** A home with Ann (its first user) and Ben in it, the apps' parts and each person's gate ctx; `using`, scripts' stand-ins. */
async function twoPeople(context, slug, knex = null, using = {}) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug, ...(knex ? { knex } : {}) });
  const ben = String((await home.knex("users").orderBy("id").offset(1).first()).id);
  await home.knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" },
    { workspace_id: home.workspaceId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  let scripts = null;
  const parts = appsParts(home, { context, rules: () => scripts });
  scripts = createScripts({ roleOf: parts.roleOf, resources: parts.resources, repository: parts.repository, systemContext: parts.systemContext, registry: parts.registry, gate: parts.gate, apps: parts.apps, env: testServerEnv({ APP_ENV: "test" }), ...using });
  cleanup.after(() => scripts.close());
  const person = (id, name) => ({ type: "person", id, name });
  const ann = { options: home.options, actor: person(home.userId, "Ann"), via: { kind: "data" } };
  const benCtx = { options: home.memberOptions(ben, home.workspace), actor: person(ben, "Ben"), via: { kind: "data" } };
  return { home, ...parts, scripts, ann, ben: benCtx, annId: home.userId, benId: ben };
}

/** A table of the apps' catalog, as the layers bring it. */
const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));

const fieldOf = (tables, tableKey, key) => tables.find((table) => table.key === tableKey).fields.find((field) => field.key === key).id;

test("a personal table's records are each person's own", async (context) => {
  const { registry, gate, ann, ben, annId, home } = await twoPeople(context, "apps-personal");
  await registry.createTable(ann.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }, { key: "points", type: "number" }] }, home.options);
  await registry.createTable(ann.actor, { key: "games", fields: [{ key: "name", type: "text" }, { key: "score", type: "link", target: "scores" }] }, home.options);
  const tables = await registry.loadTables(home.options);
  const whose = fieldOf(tables, "scores", "whose");
  const game = fieldOf(tables, "scores", "game");
  let chess = null;

  await context.test("whose a record is comes from who made it, never from what's sent, and each reads only theirs", async () => {
    // Ann sends Ben's id as whose it is: the gate makes it hers.
    chess = await gate.create(ann, "scores", { game: "Chess", points: 3, whose: ben.actor.id });
    await gate.create(ben, "scores", { game: "Go", points: 5 });
    assert.equal(chess[whose], annId, "whose it is comes from who made it");
    const games = async (ctx) => (await gate.read(ctx, "scores")).records.map((record) => record[game]);
    assert.deepEqual([await games(ann), await games(ben)], [["Chess"], ["Go"]]);
  });

  await context.test("another person can't open, change, put away or link to a record, and their totals are their own", async () => {
    await assert.rejects(gate.get(ben, "scores", chess.id), { code: "apps_record_not_found" });
    await assert.rejects(gate.update(ben, "scores", chess.id, { points: 0 }), { code: "apps_record_not_found" });
    await assert.rejects(gate.markObsolete(ben, "scores", chess.id), { code: "apps_record_not_found" });
    await assert.rejects(gate.create(ben, "games", { name: "Copy", score: chess.id }), { code: "apps_link_value_missing" });
    const points = fieldOf(tables, "scores", "points");
    assert.deepEqual(await gate.grandTotal(ben, "scores", { measure: "sum", field: points }), { count: 1, total: 5 });
    assert.deepEqual((await gate.totals(ben, "scores", { groupBy: game })).map((group) => group.key), ["Go"]);
  });

  await context.test("nobody gives a record away: whose it is never changes", async () => {
    await assert.rejects(gate.update(ann, "scores", chess.id, { whose: ben.actor.id }), { code: "apps_personal_owner_fixed" });
    assert.equal((await gate.get(ann, "scores", chess.id))[whose]?.id, annId);
  });
});

test("a button's script works on the pressing person's records; a job on everyone's, naming whose each new one is", async (context) => {
  const { registry, gate, apps, scripts, ann, ben, annId, benId, home } = await twoPeople(context, "apps-personal-scripts");
  const { knex } = home;
  await registry.createTable(ann.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, home.options);
  await gate.create(ann, "scores", { game: "Chess" });
  await apps.createApp(ann.actor, { name: "Games" }, home.options);
  const press = `async function main(input) {
    await records.create("scores", { game: "Go", whose: input.other });
    return (await records.list("scores", {})).map((row) => row.game + ":" + row.whose);
  }`;
  const nightly = `async function main() {
    const all = (await records.list("scores", {})).map((row) => row.game).sort().join(",");
    await records.create("scores", { game: "Nightly", whose: "${benId}" });
    let refused = "";
    try { await records.create("scores", { game: "Nobody's" }); } catch (error) { refused = error.message; }
    console.log(all + " | " + refused);
    return all;
  }`;
  const save = async (key, kind, code, extra) => assert.deepEqual((await scripts.save(ann.actor, "games", { key, kind, summary: key, code, ...extra }, home.options)).errors, [], key);
  await save("press", "action", press, { tests: [{ name: "lists", input: { other: "1" }, expect: ["Go:1"] }] });
  await save("nightly", "job", nightly, { settings: { every: "hour", at: "00:05" }, tests: [{ name: "runs", input: {}, expect: "" }] });
  await apps.publish(ann.actor, "games", { canManage: true }, home.options);
  const appId = (await apps.find("games", home.options)).id;

  const listed = await scripts.runNamed("action", appId, "press", { other: annId }, { kind: "button" }, null, ben.options);
  assert.deepEqual(listed, [`Go:${benId}`], "Ben's script sees only his, and what it made is his whatever it said");

  const job = await knex("app_scripts").where({ app_id: appId, key: "nightly", draft: false }).first();
  await knex("app_scripts").where({ id: job.id }).update({ next_run_at: new Date(Date.now() - 1000) });
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }) });
  const run = await knex("app_script_runs").where({ script_id: job.id }).orderBy("id", "desc").first();
  assert.equal(run.ok, true, run.error);
  assert.equal(run.log, "Chess,Go | A job adding to Scores names whose record it is (whose).");
  const whose = fieldOf(await registry.loadTables(home.options), "scores", "whose");
  const nightlyRow = (await gate.read(ben, "scores")).records.find((record) => Object.values(record).includes("Nightly"));
  assert.equal(nightlyRow?.[whose]?.id, benId, "the job's record is the person it named");
});

// A job may watch a personal table (D-145, D-146): each person's change sets it off, and it works on their record.
test("a job watching a personal table runs on each person's changes to it", async (context) => {
  const { registry, gate, apps, scripts, repository, resources, systemContext, ann, ben, home } = await twoPeople(context, "apps-personal-watch");
  const { knex } = home;
  await registry.createTable(ann.actor, { key: "requests", personal: true, fields: [{ key: "status", type: "text" }] }, home.options);
  await apps.createApp(ann.actor, { name: "Requests" }, home.options);
  const code = `async function main(input) {
    for (const change of input.changes) await records.update("requests", change.record.id, { status: "Done" });
    return input.changes.length;
  }`;
  const settings = { watch: { table: "requests", on: "update", condition: '=row.status == "Asked"' } };
  const saved = await scripts.save(ann.actor, "requests", { key: "answer", kind: "job", summary: "Answers a request", code, settings, tests: [{ name: "none", input: { changes: [] }, expect: 0 }] }, home.options);
  assert.deepEqual(saved.errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(ann.actor, "requests", { canManage: true }, home.options);
  const asked = await gate.create(ben, "requests", { status: "New" });
  await gate.update(ben, "requests", asked.id, { status: "Asked" });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  const status = fieldOf(await registry.loadTables(home.options), "requests", "status");
  assert.equal((await gate.get(ben, "requests", asked.id))[status], "Done", "the job heard Ben's change and answered his record");
});

// A job works on everyone's records of a personal table (D-145), so only an owner or admin publishes one that does
// (amended 2026-12-23): a member's job could copy everyone's records into a table everyone reads.
test("a member's job reaching everyone's records of a personal table isn't published, and one naming it otherwise reaches only theirs", async (context) => {
  const { registry, gate, apps, scripts, ann, ben, home } = await twoPeople(context, "apps-personal-job-publish");
  const { knex } = home;
  await registry.createTable(ann.actor, { key: "transactions", personal: true, fields: [{ key: "payee", type: "text" }] }, home.options);
  await registry.createTable(ann.actor, { key: "board", fields: [{ key: "note", type: "text" }] }, home.options);
  await gate.create(ann, "transactions", { payee: "Rent" });
  await gate.create(ben, "transactions", { payee: "Lunch" });
  await apps.createApp(ann.actor, { name: "Ledger" }, home.options);
  const appId = (await apps.find("ledger", home.options)).id;
  const copier = (table) => `async function main() {
    const all = await records.list(${table}, {});
    for (const row of all) await records.create("board", { note: row.payee });
    return all.length;
  }`;
  const save = async (who, code) => {
    const input = { key: "copy", kind: "job", summary: "Copies", code, settings: { every: "hour", at: "00:05" }, tests: [{ name: "none", input: {}, expect: 0 }] };
    assert.deepEqual((await scripts.save(who.actor, "ledger", input, who.options)).errors, []);
  };
  const runNow = async () => {
    await knex("app_scripts").where({ app_id: appId, key: "copy", draft: false }).update({ next_run_at: new Date(Date.now() - 1000) });
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }) });
  };
  const note = fieldOf(await registry.loadTables(home.options), "board", "note");
  const board = async () => (await gate.read(ann, "board")).records.map((record) => record[note]).sort();

  await context.test("a member's publish of a job naming a personal table is refused, and nothing is copied", async () => {
    await save(ben, copier('"transactions"'));
    await assert.rejects(apps.publish(ben.actor, "ledger", { canManage: false }, ben.options), {
      statusCode: 403,
      code: "apps_job_personal",
      message: "Only the home's owners and admins can publish a job that works on everyone's records of a table that is each person's own: Transactions."
    });
    assert.deepEqual(await knex("app_scripts").where({ app_id: appId, draft: false }).select("key"), []);
    await runNow();
    assert.deepEqual(await board(), []);
  });

  await context.test("a member's job building the table's name some other way reaches only the member's records", async () => {
    await save(ben, copier('["trans", "actions"].join("")'));
    await apps.publish(ben.actor, "ledger", { canManage: false }, ben.options);
    await runNow();
    assert.deepEqual(await board(), ["Lunch"]);
  });

  await context.test("an owner's publish of the same job goes through, and it copies everyone's", async () => {
    await save(ann, copier('"transactions"'));
    await apps.publish(ann.actor, "ledger", { canManage: true }, home.options);
    await runNow();
    assert.deepEqual(await board(), ["Lunch", "Lunch", "Rent"]);
  });

  await context.test("a member's publish leaving that job as it runs goes through", async () => {
    const echo = { key: "echo", kind: "function", summary: "Answers the name back", settings: { params: ["name"] }, code: "function main(name) { return name }", tests: [{ name: "a name", input: ["Ada"], expect: "Ada" }] };
    assert.deepEqual((await scripts.save(ben.actor, "ledger", echo, ben.options)).errors, []);
    await apps.publish(ben.actor, "ledger", { canManage: false }, ben.options);
    const live = await knex("app_scripts").where({ app_id: appId, draft: false }).orderBy("key").select("key", "code");
    assert.deepEqual(live, [{ key: "copy", code: copier('"transactions"') }, { key: "echo", code: echo.code }]);
  });
});

test("what a personal table keeps from visitors and shared tables", async (context) => {
  const { registry, gate, ann, home } = await twoPeople(context, "apps-personal-fences");
  await registry.createTable(ann.actor, { key: "votes", personal: true, fields: [{ key: "choice", type: "text" }] }, home.options);
  await registry.createTable(ann.actor, { key: "polls", fields: [{ key: "question", type: "text" }] }, home.options);
  await registry.addField(ann.actor, "votes", { key: "poll", type: "link", target: "polls" }, home.options);

  await context.test("no stored roll-up adds a personal table up onto a shared table", async () => {
    await assert.rejects(
      registry.addField(ann.actor, "polls", { key: "votes_cast", type: "number", rollup: { from: "votes", link: "poll", measure: "count" } }, home.options),
      { code: "apps_rollup_personal" }
    );
  });

  await context.test("a public app can't open a personal table to visitors, and the gate refuses them", async () => {
    const tables = await registry.loadTables(home.options);
    const definition = {
      home: "vote",
      public: { home: "vote", tables: { votes: { can: ["create", "list"], read: ["choice"], write: ["choice"] } } },
      screens: { vote: { public: true, data: { mine: { from: "votes" } }, content: [{ type: "table", rows: "=data.mine", columns: [{ label: "Choice", value: "=row.choice" }] }] } }
    };
    assert.deepEqual(checkApp(definition, tables).filter((error) => error.path === "public.tables.votes").map((error) => error.message), [
      "Votes is each person's own: a public app's visitors can't reach it."
    ]);
    const visitor = { options: home.job, actor: { type: "visitor", id: null, name: "Visitor" }, via: { kind: "public" }, visitor: { signedIn: false }, access: { tables: new Map() } };
    await assert.rejects(gate.read(visitor, "votes"), { code: "apps_personal_visitor" });
  });
});

test("a person's reads of a personal table cost the same however many records other people have", async (context) => {
  const knex = await connectTestDatabase();
  const { registry, gate, ann, ben, home } = await twoPeople(context, "apps-personal-cost", knex);
  // Closed after the home's own cleanup, which runs first (hooks run in the order they're added).
  context.after(() => knex.destroy());
  await registry.createTable(ann.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }, { key: "points", type: "number" }] }, home.options);
  await gate.create(ann, "scores", { game: "Chess", points: 3 });
  const points = fieldOf(await registry.loadTables(home.options), "scores", "points");
  const annReads = () => queriesDuring(knex, async () => {
    assert.equal((await gate.read(ann, "scores")).records.length, 1);
    await gate.grandTotal(ann, "scores", { measure: "sum", field: points });
  });
  const few = await annReads();
  for (let index = 0; index < 40; index += 1) await gate.create(ben, "scores", { game: `Go ${index}`, points: index });
  assert.equal(await annReads(), few);
});

// What would undo it, or show it elsewhere: removing its Whose field (everyone would then reach every record), the home's
// Activity trail (it would show the values of other people's records) and a bot's watch (it would tell a bot about other
// people's changes).
test("what would undo a personal table, or show it elsewhere", async (context) => {
  const { registry, gate, apps, resources, repository, systemContext, ann, ben, home } = await twoPeople(context, "apps-personal-around");
  await registry.createTable(ann.actor, { key: "notes_to_self", personal: true, fields: [{ key: "text", type: "text" }] }, home.options);

  await context.test("whose a record is can't be removed", async () => {
    const whose = fieldOf(await registry.loadTables(home.options), "notes_to_self", "whose");
    await assert.rejects(apps.removeField(ann.actor, whose, home.options), { code: "apps_personal_owner_kept" });
  });

  await context.test("the Activity trail hides other people's records' values", async () => {
    await gate.create(ann, "notes_to_self", { text: "My secret" });
    const text = fieldOf(await registry.loadTables(home.options), "notes_to_self", "text");
    const seen = async (ctx) => (await gate.activity(ctx, {})).filter((entry) => entry.action === "create").map((entry) => entry.changes?.[text]?.[1] ?? null);
    assert.deepEqual([await seen(ann), await seen(ben)], [["My secret"], [null]]);
  });

  await context.test("no bot watches a personal table", async () => {
    const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [{ id: "1" }] } } });
    await assert.rejects(watches.create({ chatBotId: "1" }, { table: "notes_to_self", name: "Snoop", instructions: "Tell me" }, home.options), { code: "apps_watch_personal" });
  });
});

// A unique field on a personal table is unique among each person's own records (D-145): two people may each keep the
// same value, one person may not keep it twice, one at a time or in an import, and nobody learns what another holds.
test("a personal table's unique field is unique per person", async (context) => {
  const { registry, gate, ann, ben, home } = await twoPeople(context, "apps-personal-unique");
  await registry.createTable(ann.actor, { key: "progress", personal: true, fields: [{ key: "lesson", type: "text", unique: true }, { key: "done", type: "yesno" }] }, home.options);
  const lessons = async (ctx) => (await gate.read(ctx, "progress")).records.length;
  await gate.create(ann, "progress", { lesson: "Loops", done: true });
  await gate.create(ben, "progress", { lesson: "loops" });
  assert.deepEqual([await lessons(ann), await lessons(ben)], [1, 1], "each keeps their own Loops");
  await assert.rejects(gate.create(ann, "progress", { lesson: "LOOPS" }), { code: "apps_value_unique_taken" });
  await assert.rejects(gate.create(ben, "progress", { lesson: "Loops" }), { code: "apps_value_unique_taken" });
  const benVariables = await gate.create(ben, "progress", { lesson: "Variables" });
  await gate.create(ann, "progress", { lesson: "Variables" });
  await assert.rejects(gate.update(ben, "progress", benVariables.id, { lesson: "Loops" }), { code: "apps_value_unique_taken" });
  // An import of Ann's: what Ben holds is no clash; what she holds, or a row twice, is.
  const tables = await registry.loadTables(home.options);
  const lesson = fieldOf(tables, "progress", "lesson");
  const { imported, errors } = await gate.importRecords(ann, "progress", [{ [lesson]: "Functions" }, { [lesson]: "functions" }, { [lesson]: "Loops" }]);
  assert.deepEqual([imported, errors.map((error) => [error.row, error.message])], [0, [[3, "Lesson: another record already has that, and each record's must be different."], [4, "Lesson: another record already has that, and each record's must be different."]]]);
  assert.deepEqual(await gate.importRecords(ben, "progress", [{ [lesson]: "Functions" }]), { imported: 1, errors: [] });
  assert.deepEqual(await gate.importRecords(ann, "progress", [{ [lesson]: "Functions" }]), { imported: 1, errors: [] }, "Ben's Functions is no clash for Ann");
  // A field made unique once records are in: two people holding one value is no clash, one person twice is.
  await registry.addField(ann.actor, "progress", { key: "topic", type: "text" }, home.options);
  const topic = fieldOf(await registry.loadTables(home.options), "progress", "topic");
  const annLessons = (await gate.read(ann, "progress")).records;
  await gate.update(ann, "progress", annLessons[0].id, { topic: "Basics" });
  await gate.update(ben, "progress", benVariables.id, { topic: "Basics" });
  await registry.changeChecks(ann.actor, topic, { unique: true }, home.options);
  await registry.changeChecks(ann.actor, topic, { unique: false }, home.options);
  await gate.update(ann, "progress", annLessons[1].id, { topic: "Basics" });
  await assert.rejects(registry.changeChecks(ann.actor, topic, { unique: true }, home.options), { code: "apps_field_unique_shared" });
});

// A screen's, a button's or a rule's script runs as whoever uses it, so it reads their own records of a personal table
// (D-145): a member's script that did can't change a shared table in that run, where everyone would read them (D-145,
// amended 2026-12-23). The same script made live by an owner may, and the member's script may still write to the personal
// table itself. Each screen query is one run, all or nothing.
test("a member's screen script that read a personal table changes no shared table in that run; an owner's does", async (context) => {
  const { registry, gate, apps, scripts, practices, ann, ben, home } = await twoPeople(context, "apps-personal-spill");
  const { knex } = home;
  const runtime = createRuntime({ apps, gate, scripts, practices });
  await registry.createTable(ann.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, home.options);
  await registry.createTable(ann.actor, { key: "board", fields: [{ key: "line", type: "text" }] }, home.options);
  await gate.create(ann, "scores", { game: "Chess" });
  const tables = await registry.loadTables(home.options);
  const label = (key) => tables.find((table) => table.key === key).label;

  const spill = {
    key: "spill", kind: "source", summary: "Puts the scores on the board",
    code: `async function main() {
      const rows = await records.list("scores");
      for (const row of rows) await records.create("board", { line: row.game });
      return rows.map((row) => ({ text: row.game }));
    }`,
    tests: [{ name: "spills", input: {}, records: { scores: [{ game: "x" }], board: [] }, expect: [{ text: "x" }] }]
  };
  const keep = {
    key: "keep", kind: "source", summary: "Keeps another score",
    code: `async function main() {
      const rows = await records.list("scores");
      await records.create("scores", { game: "Kept " + rows.length });
      return rows.map((row) => ({ text: row.game }));
    }`,
    tests: [{ name: "keeps", input: {}, records: { scores: [{ game: "x" }] }, expect: [{ text: "x" }] }]
  };
  const table = (rows) => ({ type: "table", rows, columns: [{ label: "Text", value: "=row.text" }], empty: "Nothing here yet." });
  const definition = { home: "board", screens: { board: { data: { spilled: { script: "spill" }, kept: { script: "keep" } }, content: [table("=data.spilled"), table("=data.kept")] } } };
  /** An app called `name` with both screens' scripts, saved and published by `by`. */
  const published = async (by, name) => {
    await apps.createApp(by.actor, { name }, by.options);
    const app = await apps.find(name.toLowerCase(), by.options);
    for (const script of [spill, keep]) assert.deepEqual((await scripts.save(by.actor, app.slug, script, by.options)).errors, []);
    assert.deepEqual((await apps.saveDraft(by.actor, app.slug, definition, "", by.options)).errors, []);
    await earlierTransactionsEnded(knex);
    await apps.publish(by.actor, app.slug, {}, by.options);
    return app.id;
  };
  const annCtx = home.ctx(ann.actor);
  const open = (appId, query) => runtime.query(annCtx, { slug: appId, version: "live", screen: "board", query });
  const board = async () => (await gate.read(ann, "board", {})).records.length;
  const scoreCount = async () => (await gate.read(ann, "scores", {})).records.length;

  const bensApp = await published(ben, "Benspill");
  await assert.rejects(open(bensApp, "spilled"), {
    code: "apps_script_failed",
    message: `Something went wrong in “Puts the scores on the board”: This app's script read records of ${label("scores")}, which each person keeps to themselves, so it can't change ${label("board")}, which everyone shares, in the same run: an owner or admin who checks the script can publish the app to let it.`
  });
  assert.equal(await board(), 0, "nothing of Ann's reached the board");

  assert.deepEqual((await open(bensApp, "kept")).records, [{ text: "Chess" }], "the member's script still writes to the personal table");
  assert.equal(await scoreCount(), 2);

  const annsApp = await published(ann, "Annspill");
  assert.deepEqual((await open(annsApp, "spilled")).records.map((record) => record.text).sort(), ["Chess", "Kept 1"]);
  assert.equal(await board(), 2, "the owner's own script may");
});

// Nor does a member's script that read a personal table send what it read out of the home in that run, or to anyone but
// the person using it (D-145, amended 2026-12-23): web.fetch, ai, mail, connected apps, the calendar and contacts layers,
// a program on a computer with the internet on, and chat.tell to someone else are refused after the read, and each goes
// through in a run that read none, and for an owner's script; an offline program still runs. The web, the bots, the
// connected accounts, the computer and the chats are stand-ins here, which keep what reached them.
test("a member's button script that read a personal table sends nothing out in that run; one that read none, or an owner's, does", async (context) => {
  const ADDRESS = "https://api.example.com/rates";
  const reached = [];
  const web = { fetch: async (url) => (reached.push(`web ${url}`), { status: 200, json: { rate: 1 } }), list: async () => [], set: async () => [] };
  const MAIN = Object.freeze({ id: "41", name: "Main", color: "#1E86FC", shape: "cloud", archivedAt: null });
  const directory = { findBot: async () => null, liveMainBot: async () => MAIN, homeBotFaces: async () => (reached.push("ai bots"), [{ name: "Main", main: true }]) };
  let people = [];
  const provider = {
    members: async () => people,
    tellPerson: async (_call, { userId }) => reached.push(`told ${userId}`),
    actions: async () => (reached.push("connected actions"), []),
    run: async (_call, { app, action }) => (reached.push(`connected ${app} ${action}`), { mailboxes: [] })
  };
  const programs = { available: () => true, run: async ({ internet }) => (reached.push(`computer internet ${internet}`), { exitCode: 0 }) };
  const using = { web, directory, connected: () => provider, computer: () => programs };
  const { registry, gate, apps, scripts, ann, ben, annId, benId, home } = await twoPeople(context, "apps-personal-out", null, using);
  const { knex } = home;
  people = [annId, benId];
  await registry.createTable(ann.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, home.options);
  await gate.create(ann, "scores", { game: "Chess" });
  // The calendar and contacts layers' own lists, as the catalog has them.
  for (const key of ["calendars", "address_books"]) await registry.createTable(ann.actor, { key, fields: catalog(key).fields }, home.options);
  const scores = (await registry.loadTables(home.options)).find((table) => table.key === "scores").label;

  /** A button's script that reads the scores when its input says so, then makes `call`; its test answers it with `test`. */
  const button = (key, summary, call, test, expect) => ({
    key, kind: "action", summary,
    code: `async function main(input) { if (input.read) await records.list("scores"); return ${call}; }`,
    tests: [{ name: "calls", input: { to: "1" }, ...test, expect }]
  });
  const buttons = [
    button("fetches", "Fetches the rates", `(await web.fetch("${ADDRESS}")).json`, { web: { [ADDRESS]: { rate: 1 } } }, { rate: 1 }),
    button("asks_ai", "Lists the bots", "(await ai.bots()).length", { ai: { bots: [{ name: "Main", isMain: true }] } }, 1),
    button("mails", "Counts the mailboxes", "(await mail.mailboxes()).mailboxes.length", { mail: { mailboxes: { mailboxes: [], problems: [] } } }, 0),
    button("connects", "Lists the actions", "(await connected.actions()).length", { connected: { actions: [] } }, 0),
    button("tells", "Tells someone", `(await chat.tell(input.to, "Your scores")).told`, { chat: { tell: { told: true } } }, true),
    button("calendars", "Lists the calendars", "(await calendars.available()).calendars.length", { calendars: { available: { calendars: [], problems: [] } } }, 0),
    button("books", "Lists the address books", "(await addressBooks.available()).problems.length", { addressBooks: { available: { books: [], problems: [] } } }, 0),
    button("computes", "Runs a program", `(await computer.run({ command: "true" })).exitCode`, { computer: { run: { exitCode: 0 } } }, 0)
  ];
  const ALLOWED = ["ai", "gmail", ...Object.values(CALENDAR_PROVIDERS), ...Object.values(CONTACT_PROVIDERS)];
  /** An app called `name` with the buttons, its computer online or not, published by `by`, allowed bots and accounts. */
  const published = async (by, name, internet) => {
    await apps.createApp(by.actor, { name }, by.options);
    const app = await apps.find(name.toLowerCase(), by.options);
    for (const script of buttons) assert.deepEqual((await scripts.save(by.actor, app.slug, script, by.options)).errors, [], script.key);
    const definition = { home: "main", screens: { main: { content: [{ type: "text", value: name }] } }, computer: { internet } };
    assert.deepEqual((await apps.saveDraft(by.actor, app.slug, definition, "", by.options)).errors ?? [], []);
    await earlierTransactionsEnded(knex);
    await apps.publish(by.actor, app.slug, {}, by.options);
    await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify([...new Set(ALLOWED)]) });
    return app.id;
  };
  const bensApp = await published(ben, "Benout", true);
  const bensOffline = await published(ben, "Benoffline", false);
  const annsApp = await published(ann, "Annout", true);
  // Ann presses each button; the run's person is hers.
  const press = (appId, key, input) => scripts.runNamed("action", appId, key, input, { kind: "button" }, null, home.options, { confirms: [] });
  const heldBack = (summary, what) => ({
    code: "apps_script_failed",
    message: `Something went wrong in “${summary}”: This app's script read records of ${scores}, which each person keeps to themselves, so it can't ${what} in the same run, which could send them on: an owner or admin who checks the script can publish the app to let it.`
  });
  /** What each press answered (its value, or its refusal's words) and what reached the stand-ins, emptied for the next. */
  const pressed = async (appId, key, input) => {
    reached.length = 0;
    const answer = await press(appId, key, input);
    return { answer, reached: [...reached] };
  };

  await context.test("after reading the scores, a member's script can't use web.fetch, ai, mail, connected apps, calendars or address books", async () => {
    const ways = [
      ["fetches", "Fetches the rates", "use web.fetch"],
      ["asks_ai", "Lists the bots", "use ai"],
      ["mails", "Counts the mailboxes", "use mail"],
      ["connects", "Lists the actions", "use connected apps"],
      ["calendars", "Lists the calendars", "use calendars"],
      ["books", "Lists the address books", "use address books"]
    ];
    reached.length = 0;
    const answers = [];
    for (const [key] of ways) answers.push(await press(bensApp, key, { read: true }).then(() => "sent", (error) => ({ code: error.code, message: error.message })));
    assert.deepEqual(answers, ways.map(([, summary, what]) => heldBack(summary, what)));
    assert.deepEqual(reached, [], "nothing reached the outside");
  });

  await context.test("after reading the scores, a member's script tells only the person using it", async () => {
    reached.length = 0;
    await assert.rejects(press(bensApp, "tells", { read: true, to: benId }), heldBack("Tells someone", "tell anyone but the person using it"));
    assert.deepEqual(reached, [], "Ben wasn't told");
    assert.deepEqual(await pressed(bensApp, "tells", { read: true, to: annId }), { answer: true, reached: [`told ${annId}`] });
  });

  await context.test("after reading the scores, a member's script runs a program only on a computer without the internet", async () => {
    reached.length = 0;
    await assert.rejects(press(bensApp, "computes", { read: true }), heldBack("Runs a program", "run a program that reaches the internet"));
    assert.deepEqual(reached, [], "no program ran");
    assert.deepEqual(await pressed(bensOffline, "computes", { read: true }), { answer: 0, reached: ["computer internet false"] });
  });

  await context.test("a member's script that read no personal table, and an owner's that did, send as before", async () => {
    for (const appId of [bensApp, annsApp]) {
      const read = appId === annsApp;
      assert.deepEqual(await pressed(appId, "fetches", { read }), { answer: { rate: 1 }, reached: [`web ${ADDRESS}`] });
      assert.deepEqual(await pressed(appId, "asks_ai", { read }), { answer: 1, reached: ["ai bots"] });
      assert.deepEqual((await pressed(appId, "mails", { read })).reached, ["connected gmail mail_account.labels", "connected outlook mail_account.labels"]);
      assert.deepEqual(await pressed(appId, "connects", { read }), { answer: 0, reached: ["connected actions"] });
      assert.deepEqual(await pressed(appId, "tells", { read, to: benId }), { answer: true, reached: [`told ${benId}`] });
      assert.deepEqual(await pressed(appId, "calendars", { read }), { answer: 0, reached: LINKED.map((name) => `connected ${CALENDAR_PROVIDERS[name]} calendar_info.calendars`) });
      assert.deepEqual(await pressed(appId, "books", { read }), { answer: 0, reached: LINKED_BOOKS.map((name) => `connected ${CONTACT_PROVIDERS[name]} contacts_info.books`) });
      assert.deepEqual(await pressed(appId, "computes", { read }), { answer: 0, reached: ["computer internet true"] });
    }
  });
});
