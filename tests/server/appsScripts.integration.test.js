import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http from "node:http";
import test, { after, before } from "node:test";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { appsHome, appsParts, startAppsOnce } from "../support/appsHome.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { nextSlot } from "../../packages/apps/src/server/scriptSchedule.js";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { createWebAccess } from "../../packages/apps/src/server/webAccess.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { sealedValuesFor } from "../support/sealedValues.mjs";

// Scripts (D-35, owner 2026-10-29: "make it powerful"): saved only with passing tests; buttons,
// screen data, rules on saving, formula functions, jobs on a timetable or a watch, and outside web
// calls to allowed addresses. Everything they write goes through the data gate, audited as them.
// The apps features start once for the file; each test has a home of its own, with the app Sales, its deals and notes
// tables, and the scripts it saves itself, but for the screen tests that only read, which share one home.

// The file's cleanups, newest first: the shared home goes before the features stop.
const fileCleanup = cleanupStack({ after });
let shared;
before(async () => {
  shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
});

/** The secret header the home's web list adds to its outside service's calls. */
const SECRET = "s3cret";

/**
 * A home of the test's own (`context`, whose cleanups remove it) with the app Sales and its deals and notes tables, the platform's parts wired by hand on
 * its handles as the server wires them (appsRuntime.js), except that the registry trusts its cached tables for good
 * and scripts' outside web calls may reach the test's own local service, which echoes what it got, the headers the
 * script never saw included. `save` saves a script and publishes it (D-139: a saved script is the draft's until then).
 */
async function setup(context, { owner = cleanupStack(context) } = {}) {
  const cleanup = owner;
  const home = await appsHome(cleanup, { shared, slug: "apps-scripts" });
  const { knex, userId, workspaceId, options } = home;
  const served = [];
  const service = http.createServer((request, response) => {
    served.push(`${request.method} ${request.url}`);
    if (request.url === "/big") return response.end("x".repeat(2 * 1024 * 1024));
    let body = "";
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ path: request.url, method: request.method, key: request.headers["x-api-key"] || null, body: body ? JSON.parse(body) : null }));
    });
  });
  await new Promise((resolve) => service.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${service.address().port}`;
  // A cycle: the gate runs scripts' rules inside its writes, so it asks for them late.
  let scripts = null;
  // Only the work's own queries are counted here: no refresh of the cached tables after their 5 s (appsRegistry checks that).
  // A home the file's tests share (`owner`, the file's cleanups) has no test to hold the registry's clock in.
  const { resources, repository, registry, gate, apps, practices, systemContext, roleOf } = appsParts(home, { context: context ?? undefined, rules: () => scripts });
  // The live copy's web calls (APP_ENV=production, D-69, D-87); a test copy's are checked by their own tests.
  const vaultKey = randomBytes(32).toString("base64");
  const webOn = (env) => createWebAccess({ resources, env: { MERCBOT_VAULT_KEY: vaultKey, ...env }, insecure: true, sealed: sealedValuesFor({ MERCBOT_VAULT_KEY: vaultKey, ...env }) });
  const web = webOn({ APP_ENV: "production" });
  const scriptsOf = () => createScripts({ roleOf, resources, repository, systemContext, notices: home.notices, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), web });
  scripts = scriptsOf();
  const runtime = createRuntime({ apps, gate, scripts, practices });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps });
  // Before the home's own cleanup (newest first).
  cleanup.after(async () => {
    await scripts.close();
    service.close();
  });

  const actor = { type: "person", id: userId, name: "Pat" };
  const ctx = { options, userId, canManage: true, actor, via: { kind: "data" } };
  await registry.createTable(actor, { key: "deals", fields: [{ key: "title", type: "text", required: true }, { key: "amount", type: "money" }, { key: "stage", type: "choice", choices: ["Open", "Won", "Lost"] }, { key: "ref", type: "text" }] }, options);
  await registry.createTable(actor, { key: "notes", fields: [{ key: "text", type: "text", required: true }] }, options);
  await apps.createApp(actor, { name: "Sales" }, options);
  const save = async (input) => {
    const result = await scripts.save(actor, "sales", input, options);
    if (!result.errors.length) await apps.publish(actor, "sales", {}, options);
    return result;
  };
  /** A script saved, its errors none. */
  const saved = async (input) => assert.deepEqual((await save(input)).errors, [], input.key);
  /** A deals field's id, by key. */
  const fieldOf = async (key, table = "deals") => (await gate.tableFor(table, options)).table.fields.find((field) => field.key === key).id;
  /** The notes table's texts, sorted. */
  const notes = async () => {
    const text = await fieldOf("text", "notes");
    return (await gate.read(ctx, "notes")).records.map((record) => record[text]).sort();
  };
  const appId = async () => (await apps.find("sales", options)).id;
  const runNamed = async (key, input = {}) => scripts.runNamed("action", await appId(), key, input, { kind: "button" }, null, options);
  const runDue = () => scripts.runDue({ matchChanges: watches.matchChanges });
  /** The home's web list with the test's service on it, adding its secret header. */
  const listService = () => web.set(actor, [{ origin, headers: { "X-Api-Key": SECRET } }], options);
  return {
    home, knex, userId, workspaceId, options, cleanup, served, origin, resources, registry, gate, apps, scripts, scriptsOf,
    runtime, watches, web, webOn, actor, ctx, save, saved, fieldOf, notes, appId, runNamed, runDue, listService
  };
}

// ---- Saving: only with passing tests ----

const bonus = Object.freeze({
  key: "close_deal",
  kind: "action",
  summary: "Marks a deal won and logs a note",
  code: `async function main(input) {
      const deal = await records.get("deals", input.id);
      if (!deal) return { notify: "No such deal" };
      await records.update("deals", deal.id, { stage: "Won" });
      await records.create("notes", { text: "Won " + deal.title });
      return { notify: "Closed " + deal.title };
    }`,
  tests: [{ name: "closes", input: { id: "1" }, records: { deals: [{ id: "1", title: "Acme", stage: "Open" }] }, expect: { notify: "Closed Acme" } }]
});

test("a script with a failing test isn't saved, and says what its test got", async (context) => {
  const { knex, workspaceId, save } = await setup(context);
  const failing = await save({ ...bonus, tests: [{ name: "wrong", input: { id: "1" }, records: { deals: [{ id: "1", title: "Acme" }] }, expect: { notify: "Nope" } }] });
  assert.match(failing.errors[0].message, /1 of 1 tests failed; nothing was saved/u);
  assert.deepEqual(failing.results[0].got, { notify: "Closed Acme" });
  assert.equal(await knex("app_scripts").where({ workspace_id: workspaceId }).count("* as n").first().then((row) => Number(row.n)), 0);
});

test("a script needs a key of letters, digits and _ and at least one test", async (context) => {
  const { save } = await setup(context);
  assert.deepEqual((await save({ ...bonus, key: "Bad Key", tests: [] })).errors, [
    { path: "key", message: "use a–z, 0–9 and _, starting with a letter (e.g. score_leads)." },
    { path: "tests", message: "needs at least one test: { name, input, expect }." }
  ]);
});

test("a script whose tests pass is saved, and each save is a new version", async (context) => {
  const { save } = await setup(context);
  const saved = await save(bonus);
  assert.deepEqual([saved.errors, saved.script.version], [[], 1]);
  assert.equal((await save(bonus)).script.version, 2, "saving again is a new version");
});

// ---- Screens: a button runs a script, whose writes go through the gate, audited as the script ----

const screens = Object.freeze({
  home: "deals",
  screens: {
    deals: {
      params: { id: { type: "string" } },
      data: { deal: { record: "deals", id: "=params.id" }, ranking: { script: "ranking", input: { stage: "Open" } }, stats: { script: "stats" } },
      content: [
        { type: "button", label: "Close", do: [{ runScript: { script: "close_deal", input: { id: "=data.deal.id" } } }] },
        { type: "button", label: "VAT", do: [{ notify: '="VAT " + string(vat(data.deal.amount))' }] },
        { type: "table", rows: "=data.ranking", columns: [{ label: "Deal", value: "=row.title" }, { label: "Place", value: "=string(row.place)" }], empty: "Nothing here yet." },
        { type: "chart", label: "By stage", kind: "bar", rows: "=data.stats", measure: "count" },
        { type: "text", value: '="Total " + string(data.stats.size())' }
      ]
    },
    board: {
      public: true,
      data: { mine: { script: "ranking", input: { stage: "Open", who: "=visitor.email" } } },
      content: [{ type: "table", rows: "=data.mine", columns: [{ label: "Deal", value: "=row.title" }], empty: "Nothing here yet." }]
    }
  },
  public: { home: "board", tables: { deals: { can: ["list"], rows: "all", read: ["title", "amount", "stage"] } } }
});

const ranking = Object.freeze({
  key: "ranking", kind: "source", summary: "Open deals by size, numbered",
  code: `async function main(input) {
      const rows = await records.list("deals", { where: "=stage == params.stage", params: { stage: input.stage }, sort: "-amount" });
      return rows.map((row, index) => ({ title: row.title, place: index + 1 }));
    }`,
  tests: [{ name: "numbers", input: { stage: "Open" }, records: { deals: [{ title: "A", amount: 5, stage: "Open" }, { title: "B", amount: 9, stage: "Open" }, { title: "C", amount: 7, stage: "Won" }] }, expect: [{ title: "B", place: 1 }, { title: "A", place: 2 }] }]
});

const stats = Object.freeze({
  key: "stats", kind: "source", summary: "Deals per stage",
  code: `async function main() {
      const groups = await records.totals("deals", { groupBy: "stage", all: true });
      return groups.map((group) => ({ label: group.key, value: group.count }));
    }`,
  tests: [{ name: "groups", input: null, records: { deals: [{ title: "A", stage: "Open" }, { title: "B", stage: "Open" }] }, expect: [{ label: "Open", value: 2 }] }]
});

const vat = Object.freeze({
  key: "vat", kind: "function", summary: "VAT on an amount in cents", settings: { params: ["amount"] },
  code: "function main(amount) { return Math.round(amount * 0.22) / 100 }",
  tests: [{ name: "22%", input: [10000], expect: 22 }]
});

/**
 * The home of `setup` with the deal Acme (open, $1,200) and the Sales screens above published with their four scripts.
 * `readingScreens()` is one such home for the file's tests that only read it.
 */
async function withScreens(context, options) {
  const f = await setup(context, options);
  const deal = await f.gate.create(f.ctx, "deals", { title: "Acme", amount: 120000, stage: "Open" });
  // Saved to the draft, then published once with the screens.
  for (const script of [bonus, ranking, stats, vat]) assert.deepEqual((await f.scripts.save(f.actor, "sales", script, f.options)).errors, [], script.key);
  assert.deepEqual((await f.apps.saveDraft(f.actor, "sales", screens, "", f.options)).errors, []);
  await f.apps.publish(f.actor, "sales", {}, f.options);
  return { ...f, deal, page: { slug: "sales", version: "live", screen: "deals", params: { id: deal.id } } };
}
let reading = null;
const readingScreens = () => (reading ??= withScreens(null, { owner: fileCleanup }));

test("the draft check refuses a script or function the app doesn't have, by name", async (context) => {
  const { apps, actor, options } = await setup(context);
  const early = await apps.saveDraft(actor, "sales", screens, "", options);
  const earlyText = early.errors.map((error) => error.message).join("\n");
  assert.match(earlyText, /no source script "ranking"/u);
  assert.match(earlyText, /there is no formula or function "vat"\. This app's: none\./u, "an unknown function is refused, by name");
});

test("the scripts' test stand-in pages through records as the real ones do", async (context) => {
  const { scripts, options } = await setup(context);
  const many = Array.from({ length: 150 }, (_, index) => ({ title: `D${index}` }));
  const paging = await scripts.test({ key: "count_all", kind: "action", summary: "Counts deals page by page", code: "async function main() { let count = 0; for (let page = 1; ; page += 1) { const rows = await records.list('deals', { limit: 100, page }); count += rows.length; if (rows.length < 100) break } return count }", tests: [{ name: "150", input: {}, records: { deals: many }, expect: 150 }, { name: "100", input: {}, records: { deals: many.slice(0, 100) }, expect: 100 }] }, options);
  assert.deepEqual(paging.results.map((result) => result.passed), [true, true]);
});

test("a screen's data runs its source scripts", async () => {
  const { runtime, ctx, page } = await readingScreens();
  assert.deepEqual(await runtime.query(ctx, { ...page, query: "ranking" }), { records: [{ title: "Acme", place: 1 }] });
  assert.deepEqual((await runtime.query(ctx, { ...page, query: "stats" })).records, [{ label: "Open", value: 1, key: "Open", count: 1, total: 1 }]);
});

test("a public screen's script data reaches only what the app's visitor access lists", async () => {
  const { home, registry, runtime, options, page } = await readingScreens();
  // A public screen's script data reaches only what the app's visitor access lists (D-66).
  const visitor = { signedIn: false, email: "" };
  // A visitor's calls run in the home's system context, as the public routes of a copy that serves public apps make them.
  const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: "Sales (public form)" }, visitor, access: compile(screens, await registry.loadTables(options), visitor) };
  assert.deepEqual(await runtime.query(visitorCtx, { slug: "sales", screen: "board", query: "mine" }), { records: [{ title: "Acme", place: 1 }] });
  const titlesOnly = compile({ public: { tables: { deals: { can: ["list"], rows: "all", read: ["title"] } } } }, await registry.loadTables(options), visitor);
  await assert.rejects(runtime.query({ ...visitorCtx, access: titlesOnly }, { slug: "sales", screen: "board", query: "mine" }), /Something went wrong.*Visitors can't read/su, "filtering by stage needs stage to be readable");
  await assert.rejects(runtime.query(visitorCtx, { ...page, query: "ranking" }), /That screen doesn't exist/u, "internal screens stay closed to visitors");
});

test("a formula calls the app's script function", async () => {
  const { runtime, ctx, page } = await readingScreens();
  assert.deepEqual(await runtime.action(ctx, { ...page, path: "content/1/do" }), { effects: [{ notify: "VAT 264" }] });
});

test("a button runs its script, whose writes go through the gate, audited as the script", async (context) => {
  const { knex, workspaceId, gate, runtime, ctx, page, deal, fieldOf, notes } = await withScreens(context);
  assert.deepEqual(await runtime.action(ctx, { ...page, path: "content/0/do" }), { effects: [{ notify: "Closed Acme" }] });
  assert.equal((await gate.get(ctx, "deals", deal.id))[await fieldOf("stage")], "Won");
  assert.deepEqual(await notes(), ["Won Acme"]);
  const audit = await knex("audit_events").where({ workspace_id: workspaceId, action: "create" }).whereRaw("via->>'kind' = 'script'").first();
  assert.deepEqual([audit.actor.type, audit.via.script], ["script", "close_deal"]);
});

test("with no draft to preview, a button's script doesn't run", async () => {
  const { runtime, ctx, page, deal, notes } = await readingScreens();
  assert.deepEqual((await runtime.action(ctx, { ...page, version: "draft", path: "content/0/do" })).wouldRun, [{ script: "close_deal", input: { id: deal.id } }]);
  assert.deepEqual(await notes(), [], "nothing ran");
});

test("a switched-off button script says so", async (context) => {
  const { scripts, runtime, actor, ctx, options, page } = await withScreens(context);
  await scripts.setEnabled(actor, "sales", "close_deal", false, options);
  await assert.rejects(runtime.action(ctx, { ...page, path: "content/0/do" }), {
    message: "“Marks a deal won and logs a note” is switched off: an owner or admin can switch it on in the app's Logic tab."
  });
});

// ---- The Scripts tab ----

test("the Scripts tab lists a home's scripts with their app's look and last run", async (context) => {
  const { knex, workspaceId, scripts, runtime, ctx, options, page } = await withScreens(context);
  await runtime.action(ctx, { ...page, path: "content/0/do" });
  const runs = await scripts.list("sales", {}, options);
  assert.equal(runs.scripts.find((script) => script.key === "close_deal").runs[0].ok, true);
  // The Scripts tab: every script of the home, with its app (its look too, for the tab's headings, D-202) and its last run.
  const closeDeal = (await scripts.overview({}, options)).find((script) => script.key === "close_deal");
  const sales = await knex("apps").where({ workspace_id: workspaceId, slug: "sales" }).first("name", "icon", "color", "picture");
  assert.deepEqual([closeDeal.app, closeDeal.lastRun.ok], [{ slug: "sales", ...sales }, true]);
});

test("another home sees none of this home's scripts, nor its apps", async (context) => {
  const { home, userId, workspaceId, scripts, options, saved } = await setup(context);
  await saved(bonus);
  assert.deepEqual((await scripts.overview({}, options)).map((script) => script.key), ["close_deal"]);
  assert.deepEqual(await scripts.overview({}, home.memberOptions(userId, { id: String(Number(workspaceId) + 1000000), slug: "elsewhere" })), []);
});

test("the Scripts tab lists one kind of script when asked", async (context) => {
  const { scripts, options, saved } = await setup(context);
  await saved(bonus);
  // Only one kind when asked (the home's recurring tasks read its jobs, D-132): close_deal is a button's.
  assert.deepEqual((await scripts.overview({ kind: "job" }, options)).map((script) => script.key), []);
  assert.deepEqual((await scripts.overview({ kind: "action" }, options)).map((script) => script.key), ["close_deal"]);
});

test("the Logic tab's list reads every script's latest runs in the same queries however many scripts there are", async (context) => {
  const { knex, workspaceId, scripts, gate, ctx, options, actor, saved, appId, runNamed } = await setup(context);
  await saved(bonus);
  await runNamed("close_deal", { id: (await gate.create(ctx, "deals", { title: "Acme" })).id });
  const listed = () => queriesAndAnswer(knex, () => scripts.list("sales", { runs: 2 }, options));
  const before = await listed();
  const app = await appId();
  const extra = Array.from({ length: 10 }, (_, index) => ({
    id: `s_listcost${String(index).padStart(6, "0")}`, workspace_id: workspaceId, app_id: app, key: `extra_${index}`,
    summary: `Extra ${index}`, code: "async function main() { return {} }", created_by: actor
  }));
  await knex("app_scripts").insert(extra);
  await knex("app_script_runs").insert(extra.flatMap((script) => [1, 2, 3].map((ms) => ({ workspace_id: workspaceId, script_id: script.id, ok: ms !== 3, ms }))));
  const after = await listed();
  assert.deepEqual([before.answer.scripts.length, after.answer.scripts.length], [1, 11]);
  assert.deepEqual(after.answer.scripts.find((script) => script.key === "extra_0").runs.map((run) => [run.ms, run.ok]), [[3, false], [2, true]], "the latest runs, newest first");
  assert.deepEqual(after.answer.scripts.filter((script) => script.key.startsWith("extra_")).map((script) => script.runs.length), Array(10).fill(2), "each its 2 latest of 3");
  assert.equal(after.queries, before.queries, `${after.answer.scripts.length} scripts took ${after.queries} queries, ${before.answer.scripts.length} took ${before.queries}`);
});

// ---- A run's limits ----

test("a script past its call budget fails in place, with a friendly message", async (context) => {
  const { saved, runNamed } = await setup(context);
  await saved({ ...bonus, key: "greedy", code: "async function main() { for (let i = 0; i < 60; i += 1) await records.list('deals'); return {} }", tests: [{ name: "runs", input: {}, records: {}, expect: {} }] });
  await assert.rejects(runNamed("greedy"), /Something went wrong in “Marks a deal won and logs a note”: at most 50 record calls per run/u);
});

test("a sort given as a list of its one field sorts as its text does", async (context) => {
  const { gate, ctx, saved, runNamed } = await setup(context);
  for (const [title, amount] of [["Small", 100], ["Big", 900], ["Middle", 500]]) await gate.create(ctx, "deals", { title, amount });
  await saved({ ...bonus, key: "sorted", code: "async function main(input) { return { notify: (await records.list('deals', input.sort ? { sort: input.sort } : {})).map((row) => row.title).join() } }", tests: [{ name: "runs", input: {}, records: {}, expect: { notify: "" } }] });
  assert.deepEqual(await runNamed("sorted", { sort: ["-amount"] }), { notify: "Big,Middle,Small" });
  assert.deepEqual(await runNamed("sorted", { sort: "-amount" }), { notify: "Big,Middle,Small" });
});

// ---- Rules on saving: refuse, or fill in fields, wherever the change comes from ----

const dealRules = Object.freeze({
  key: "deal_rules", kind: "rule", summary: "Big deals need a title of 3+ letters; every deal gets a reference",
  settings: { table: "deals" },
  code: `async function main({ action, record, previous }) {
      if (record.title.length < 3) return { refuse: "A deal's title needs at least 3 letters." };
      if (!record.ref) {
        const all = await records.list("deals", { limit: 100 });
        return { set: { ref: "D-" + (all.length + 1) } };
      }
      return {};
    }`,
  tests: [
    { name: "short", input: { action: "create", record: { title: "AB" }, previous: null }, expect: { refuse: "A deal's title needs at least 3 letters." } },
    { name: "reference", input: { action: "create", record: { title: "Big", ref: null }, previous: null }, records: { deals: [{ title: "Acme" }] }, expect: { set: { ref: "D-2" } } }
  ]
});

/** The home of `setup` with the deal Acme, saved before any rule, and the rule deal_rules. */
async function withRules(context) {
  const f = await setup(context);
  await f.gate.create(f.ctx, "deals", { title: "Acme", amount: 120000, stage: "Open" });
  await f.saved(dealRules);
  return f;
}

test("a rule fills in a field, on a bot's write too", async (context) => {
  const { gate, ctx, fieldOf } = await withRules(context);
  const made = await gate.create({ ...ctx, actor: { type: "bot", id: "7", name: "Otto" } }, "deals", { title: "Globex" });
  assert.equal(made[await fieldOf("ref")], "D-2", "a bot's write gets the rule too");
});

test("a rule refuses a person's create, an update and an import alike", async (context) => {
  const { gate, ctx, fieldOf } = await withRules(context);
  const made = await gate.create(ctx, "deals", { title: "Globex" });
  await assert.rejects(gate.create(ctx, "deals", { title: "AB" }), /at least 3 letters/u);
  await assert.rejects(gate.update(ctx, "deals", made.id, { title: "Gx" }), /at least 3 letters/u);
  const imported = await gate.importRecords(ctx, "deals", [{ [await fieldOf("title")]: "No" }]);
  assert.match(imported.errors[0].message, /at least 3 letters/u, "imports too");
});

test("a rule on create alone leaves updates be", async (context) => {
  const { gate, ctx, saved, fieldOf } = await withRules(context);
  const made = await gate.create(ctx, "deals", { title: "Globex" });
  // A rule on create alone (settings.on) leaves updates be.
  await saved({
    key: "no_forbidden", kind: "rule", summary: "New deals can't be called Forbidden",
    settings: { table: "deals", on: ["create"] },
    code: `async function main({ record }) { return record.title === "Forbidden" ? { refuse: "Not that title." } : {} }`,
    tests: [{ name: "refuses", input: { action: "create", record: { title: "Forbidden" }, previous: null }, expect: { refuse: "Not that title." } }]
  });
  await assert.rejects(gate.create(ctx, "deals", { title: "Forbidden" }), /Not that title/u);
  await gate.update(ctx, "deals", made.id, { title: "Forbidden" });
  assert.equal((await gate.get(ctx, "deals", made.id))[await fieldOf("title")], "Forbidden");
});

test("a broken rule refuses saves rather than letting data past it", async (context) => {
  const { knex, workspaceId, gate, ctx } = await withRules(context);
  await knex("app_scripts").where({ workspace_id: workspaceId, key: "deal_rules" }).update({ code: "function main() { return null.x }" });
  await assert.rejects(gate.create(ctx, "deals", { title: "Initech" }), {
    code: "apps_rule_failed",
    message: "“Big deals need a title of 3+ letters; every deal gets a reference” has a fault and stopped; nothing changed. An owner or admin can switch it off in the Logic tab."
  });
});

test("an owner switching a rule off lets saves through again", async (context) => {
  const { knex, workspaceId, scripts, gate, actor, ctx, options, fieldOf } = await withRules(context);
  await knex("app_scripts").where({ workspace_id: workspaceId, key: "deal_rules" }).update({ code: "function main() { return null.x }" });
  await scripts.setEnabled(actor, "sales", "deal_rules", false, options);
  const initech = await gate.create(ctx, "deals", { title: "Initech" });
  const valueOf = async (key) => initech[await fieldOf(key)] ?? null;
  assert.deepEqual([await valueOf("title"), await valueOf("ref")], ["Initech", null], "saved as given: no rule filled in its reference");
});

// ---- Jobs: on a timetable and on a watch, run once ----

const nightly = Object.freeze({
  key: "nightly", kind: "job", summary: "Counts deals into a note", settings: { every: "day", at: "02:00", timeZone: "Europe/Rome" },
  code: `async function main(input) { const all = await records.list("deals"); await records.create("notes", { text: "Nightly: " + all.length }); return all.length }`,
  tests: [{ name: "counts", input: {}, records: { deals: [{ title: "A" }] }, expect: 1 }]
});

test("a job on a timetable is scheduled for its next slot, and runs there once", async (context) => {
  const { knex, workspaceId, gate, ctx, saved, runDue, notes } = await setup(context);
  await gate.create(ctx, "deals", { title: "Acme" });
  // The clock stands still while the job is scheduled and run, so its next slot is exactly the one after that moment.
  const scheduledAt = Date.now();
  const slot = nextSlot(nightly.settings, new Date(scheduledAt)).toISOString();
  context.mock.timers.enable({ apis: ["Date"], now: scheduledAt });
  await saved(nightly);
  const job = await knex("app_scripts").where({ workspace_id: workspaceId, key: "nightly", draft: false }).first();
  assert.equal(new Date(job.next_run_at).toISOString(), slot, "scheduled for the next 02:00 in Rome");
  await knex("app_scripts").where({ id: job.id }).update({ next_run_at: new Date(scheduledAt - 1000) });
  await runDue();
  const afterRun = await knex("app_scripts").where({ id: job.id }).first();
  assert.equal(new Date(afterRun.next_run_at).toISOString(), slot, "moved to the next slot");
  await runDue();
  assert.deepEqual([(await knex("app_script_runs").where({ script_id: job.id })).length, await notes()], [1, ["Nightly: 1"]], "not twice");
});

// D-15: every server's loop asks for due jobs; a job's slot is claimed once (SKIP LOCKED), whichever asks first.
test("two servers asking at once for a job whose slot has come run it once", async (context) => {
  const { knex, workspaceId, cleanup, scripts, scriptsOf, watches, saved } = await setup(context);
  await saved(nightly);
  const other = scriptsOf();
  cleanup.after(() => other.close());
  const job = await knex("app_scripts").where({ workspace_id: workspaceId, key: "nightly", draft: false }).first();
  await knex("app_scripts").where({ id: job.id }).update({ next_run_at: knex.raw("now() - interval '1 minute'") });
  await Promise.all([scripts.runDue({ matchChanges: watches.matchChanges }), other.runDue({ matchChanges: watches.matchChanges })]);
  assert.equal((await knex("app_script_runs").where({ script_id: job.id })).length, 1, "one run of the slot, by one server");
});

test("a watching job runs once for the change its condition matches", async (context) => {
  const { knex, gate, ctx, saved, runDue, notes } = await setup(context);
  const made = await gate.create(ctx, "deals", { title: "Globex", stage: "Open" });
  // The watch's cursor starts at the database's change horizon, which a transaction still open in it holds back: once
  // every change so far is past it, the watch sees only what follows, and each runDue below sees the change made just
  // before it.
  await earlierTransactionsEnded(knex);
  await saved({
    key: "on_won", kind: "job", summary: "Notes every won deal", settings: { watch: { table: "deals", on: "update", condition: '=row.stage == "Won"' } },
    code: `async function main(input) { for (const change of input.changes) await records.create("notes", { text: "Won: " + change.record.title }); return input.changes.length }`,
    tests: [{ name: "notes", input: { changes: [{ record: { title: "A" } }] }, expect: 1 }]
  });
  await gate.update(ctx, "deals", made.id, { amount: 500 }); // not won yet: no match (a condition reads the record as it is now)
  await earlierTransactionsEnded(knex);
  await runDue();
  assert.deepEqual(await notes(), [], "no match, no run");
  await gate.update(ctx, "deals", made.id, { stage: "Won" });
  await earlierTransactionsEnded(knex);
  for (let round = 0; round < 3; round += 1) await runDue();
  assert.deepEqual(await notes(), ["Won: Globex"], "the watch ran once for the won change");
});

test("a watching job hears of every change past a page of them, the first 100 in full", async (context) => {
  const { knex, workspaceId, gate, ctx, saved, runDue, notes } = await setup(context);
  // More changes than one page (1,000): the job hears of every one, the first 100 in full.
  const made = await gate.create(ctx, "deals", { title: "Globex" });
  // An update before the job, whose audit row the changes below copy: the job's cursor starts after it.
  await gate.update(ctx, "deals", made.id, { amount: 100 });
  await earlierTransactionsEnded(knex);
  await saved({
    key: "count_changes", kind: "job", summary: "Notes how many deals changed", settings: { watch: { table: "deals", on: "update" } },
    code: `async function main(input) { const count = input.changes.length + input.more; await records.create("notes", { text: "Changed: " + count }); return count }`,
    tests: [{ name: "counts", input: { changes: [{ record: { title: "A" } }], more: 2 }, expect: 3 }]
  });
  // The job's cursor is a transaction horizon: the changes below come after the save's.
  await earlierTransactionsEnded(knex);
  const sample = await knex("audit_events").where({ workspace_id: workspaceId, action: "update", record_id: String(made.id) }).first();
  const copy = { workspace_id: workspaceId, actor: sample.actor, via: { kind: "data" }, table_id: sample.table_id, record_id: sample.record_id, action: "update", changes: {} };
  await knex("audit_events").insert(Array.from({ length: 1199 }, () => copy));
  await gate.update(ctx, "deals", made.id, { amount: 600 });
  await earlierTransactionsEnded(knex);
  for (let round = 0; round < 3; round += 1) await runDue();
  assert.deepEqual(await notes(), ["Changed: 1200"]);
});

// ---- Outside web: allowed addresses only, secret headers added by the server ----

const ping = (origin) => ({
  key: "ping", kind: "action", summary: "Asks the outside service",
  code: `async function main() { const answer = await web.fetch("${origin}/hello?x=1", { method: "POST", body: { hi: 1 } }); return { notify: answer.json.key + " " + answer.json.path + " " + answer.json.body.hi } }`,
  tests: [{ name: "answer", input: {}, web: { [`${origin}/hello?x=1`]: { key: "k", path: "/p", body: { hi: 1 } } }, expect: { notify: "k /p 1" } }]
});

test("the home's web list takes only https addresses, and null keeps a secret header's stored value", async (context) => {
  const { web, actor, options, origin } = await setup(context);
  await assert.rejects(web.set(actor, [{ origin: "not a url" }], options), /isn't an https address/u);
  assert.deepEqual(await web.set(actor, [{ origin, headers: { "X-Api-Key": SECRET } }], options), [{ origin, secretHeaders: ["X-Api-Key"] }]);
  assert.deepEqual(await web.set(actor, [{ origin, headers: { "X-Api-Key": null } }], options), [{ origin, secretHeaders: ["X-Api-Key"] }], "null keeps the stored value");
});

test("a script's web call carries the secret headers the server adds", async (context) => {
  const { origin, saved, runNamed, listService } = await setup(context);
  await listService();
  await saved(ping(origin));
  assert.deepEqual(await runNamed("ping"), { notify: `${SECRET} /hello?x=1 1` });
});

test("a test copy's POST is logged with JSKIT's line, answered as done, and never sent", async (context) => {
  const { webOn, options, origin, served, listService } = await setup(context);
  await listService();
  // A test copy (APP_ENV development, test or staging, D-69, D-87) sends nothing but reads: its POST is logged with
  // JSKIT's line and answered as done, and the outside service never hears of it.
  const logged = context.mock.method(console, "info", () => {});
  const said = {
    development: `Development: the script's POST to ${origin}/hello was logged, not sent.`,
    test: `Test: the script's POST to ${origin}/hello was logged, not sent.`,
    staging: `Staging: the script's POST to ${origin}/hello was logged, not sent: only production acts for real.`
  };
  for (const where of Object.keys(said)) {
    const copy = webOn({ APP_ENV: where });
    assert.deepEqual(await copy.fetch(`${origin}/hello?x=1`, { method: "POST", body: { hi: 1 } }, options), { status: 200, ok: true, headers: { "content-type": "" }, text: "", json: null, simulated: true }, where);
  }
  assert.deepEqual(served, []);
  assert.deepEqual(logged.mock.calls.map((call) => call.arguments).filter(([fields]) => fields?.appEnv), Object.entries(said).map(([where, line]) => [
    { appEnv: where, kind: "webhook", method: "POST", origin },
    line
  ]));
});

test("a copy that doesn't say where it runs refuses a POST before sending it", async (context) => {
  const { webOn, options, origin, served, listService } = await setup(context);
  await listService();
  await assert.rejects(webOn({}).fetch(`${origin}/hello?x=1`, { method: "POST", body: { hi: 1 } }, options), /APP_ENV is not set/u);
  assert.deepEqual(served, []);
});

test("a test copy's GET still reaches the outside service", async (context) => {
  const { webOn, options, origin, served, listService } = await setup(context);
  await listService();
  assert.equal((await webOn({ APP_ENV: "test" }).fetch(`${origin}/hello`, {}, options)).json.key, SECRET);
  assert.deepEqual(served, ["GET /hello"]);
});

test("a script makes at most 5 web calls per run", async (context) => {
  const { origin, served, saved, runNamed, listService } = await setup(context);
  await listService();
  await saved({ key: "chatty", kind: "action", summary: "Calls too often", code: `async function main() { for (let i = 0; i < 6; i += 1) await web.fetch("${origin}/x"); return {} }`, tests: [{ name: "fake", input: {}, web: { [`${origin}/x`]: { ok: 1 } }, expect: {} }] });
  await assert.rejects(runNamed("chatty"), /at most 5 web calls per run/u);
  assert.deepEqual(served, Array(5).fill("GET /x"));
});

test("a web answer over 1 MB is cut off", async (context) => {
  const { origin, saved, runNamed, listService } = await setup(context);
  await listService();
  await saved({ key: "greedy_web", kind: "action", summary: "Reads a big answer", code: `async function main() { await web.fetch("${origin}/big"); return {} }`, tests: [{ name: "fake", input: {}, web: { [`${origin}/big`]: "small" }, expect: {} }] });
  await assert.rejects(runNamed("greedy_web"), /larger than 1 MB/u);
});

test("an address taken off the home's list is refused", async (context) => {
  const { web, actor, options, origin, served, saved, runNamed, listService } = await setup(context);
  await listService();
  await saved(ping(origin));
  await web.set(actor, [], options);
  await assert.rejects(runNamed("ping"), /isn't on this home's list/u);
  assert.deepEqual(served, []);
});

test("without the test switch, http and private addresses are refused even when listed", async (context) => {
  const { knex, workspaceId, actor, options, origin, resources } = await setup(context);
  const strict = createWebAccess({ resources, env: {}, sealed: sealedValuesFor({}) });
  await knex("app_web_access").insert({ workspace_id: workspaceId, origin: "https://127.0.0.1", created_by: actor });
  await assert.rejects(strict.fetch("https://127.0.0.1/x", {}, options), /private network address/u);
  await assert.rejects(strict.fetch(`${origin}/x`, {}, options), /isn't an https address/u);
});
