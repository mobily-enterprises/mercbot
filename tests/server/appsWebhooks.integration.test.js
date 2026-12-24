import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { appsHome, appsParts, startAppsOnce } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { WEBHOOK_LIMITS, createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createAppRemoval } from "../../packages/apps/src/server/appRemoval.js";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// Webhooks for apps (D-213): a script opens an address for another service; each call becomes one record in the table
// the script named, which the app's watching job takes, never a bot or the AI; repeats, closed or wrong addresses, calls
// too large and calls past the limits are answered without a record. The limits and the 30 days calls are kept run on
// the database's clock, as every server's leases and due times do (D-15): each server's own clock, which may be off,
// counts nothing. Here the server's clock is days behind the database's, and the tests move calls back in time instead.

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "webhook test secret" });
const START = Date.parse("2026-12-02T09:00:00.000Z");
const DAY = 86_400_000;
const tokenOf = (address) => address.split("/api/hooks/")[1];
const refused = (statusCode, message, code) => (error) => {
  assert.deepEqual({ statusCode: error.statusCode, message: error.message, code: error.code }, { statusCode, message, code });
  return true;
};
const NOT_FOUND = refused(404, "There is no webhook at this address.", "apps_webhook_missing");
const BUSY = refused(429, "This webhook takes at most 60 calls a minute and 2,000 a day: send this call again later.", "apps_webhook_busy");
// A rule of the pushes table that refuses a call whose body says "spam".
const NO_SPAM = 'async function main({ record }) { return String(record.body || "").includes("spam") ? { refuse: "No spam here." } : {} }';

// The apps features and the script pool, started once for the file: each test has a home, its app and its address of its
// own on them, which go with the test.
const fileCleanup = cleanupStack({ after });
let shared = null;
let pool = null;
before(async () => {
  shared = await startAppsOnce();
  fileCleanup.after(() => shared.stop());
  pool = createScriptPool();
  fileCleanup.after(() => pool.close());
});

async function setup(context, slug, { rule = false } = {}) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug, shared });
  const { knex, userId, workspaceId, options } = home;
  let scripts = null;
  const parts = appsParts(home, { context, rules: () => scripts });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  // The server's own clock, days behind the database's: no call is kept, counted or removed by it.
  const clock = { at: START };
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env: ENV, now: () => new Date(clock.at) });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: ENV, webhooks, pool });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const pushFields = [{ key: "body", type: "longtext" }, { key: "headers", type: "longtext" }, { key: "received", type: "datetime" }, { key: "seen", type: "yesno" }, { key: "batch", type: "number" }];
  const pushTable = await registry.createTable(owner, { key: "pushes", fields: pushFields }, options);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  await apps.createApp(owner, { name: "Hooks" }, options);
  const save = async (script) => assert.deepEqual((await scripts.save(owner, "hooks", script, options)).errors, []);
  const action = (key, code, answers) => ({ key, kind: "action", summary: `The ${key} button`, code, tests: [{ name: "runs", input: {}, webhooks: answers, expect: Object.values(answers)[0] }] });
  await save(action("open", 'async function main(input) { return await webhooks.address("google", { table: input.table || "pushes" }) }', { address: "https://copy.test/api/hooks/1.x" }));
  await save(action("renew", 'async function main() { return await webhooks.renew("google") }', { renew: "https://copy.test/api/hooks/1.y" }));
  await save(action("close", 'async function main() { return await webhooks.close("google") }', { close: true }));
  await save({ key: "tokens", kind: "action", summary: "Two tokens", code: 'async function main() { return [await webhooks.token(), await webhooks.token()] }', tests: [{ name: "two", input: {}, webhooks: { token: "t" }, expect: ["t", "t"] }] });
  // The app's watching job: what a webhook's calls are for, run as any job is (D-131). It marks each call it took with
  // how many it took together.
  const code = 'async function main(input) { for (const change of input.changes) await records.update("pushes", change.record.id, { seen: true, batch: input.changes.length }); return input.changes.length; }';
  await save({ key: "take_pushes", kind: "job", summary: "Takes new pushes", code, settings: { watch: { table: "pushes", on: "create" } }, tests: [{ name: "none", input: { changes: [] }, expect: 0 }] });
  if (rule) {
    await save({
      key: "no_spam", kind: "rule", summary: "No spam", settings: { table: "pushes", on: ["create"] }, code: NO_SPAM,
      tests: [{ name: "spam", input: { action: "create", record: { body: "spam" }, previous: null }, expect: { refuse: "No spam here." } }]
    });
  }
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "hooks", {}, options);
  const appId = (await apps.find("hooks", options)).id;
  const press = (key, input = {}) => scripts.runNamed("action", appId, key, input, { kind: "button" }, null, options);
  const pushes = async () => (await gate.read(home.ctx(owner), "pushes", { page: { size: 200, number: 1 } })).records;
  const fieldId = (key) => pushTable.fields.find((entry) => entry.key === key).id;
  // A push as `{ key: value }` by field key, without its id and the gate's own fields.
  const valuesOf = (record) => Object.fromEntries(pushFields.map(({ key }) => [key, record[fieldId(key)]]));
  // This home's webhooks and their calls alone: other tests' homes share the tables.
  const ownWebhooks = () => knex("app_webhooks").where({ workspace_id: workspaceId });
  const calls = async () => (await knex("app_webhook_calls").where({ workspace_id: workspaceId }).select("dedupe_key", "received_at").orderBy("id"))
    .map((row) => ({ key: row.dedupe_key, at: row.received_at.toISOString() }));
  // Calls an address took before, as its own calls leave them, on the database's clock: `count` of them, the newest `ago`
  // ms before its now and each `spacing` ms before the next.
  const seed = (webhookId, count, spacing, ago = spacing) =>
    knex.raw(
      `insert into app_webhook_calls (workspace_id, webhook_id, dedupe_key, received_at)
       select ?, ?, 'seeded:' || n, now() - make_interval(secs => (?::bigint + (n - 1) * ?::bigint) / 1000.0) from generate_series(1, ?) as n`,
      [workspaceId, webhookId, ago, spacing, count]
    );
  /** The call kept as `key` moved `ms` back: as if it had come that much earlier. */
  const earlier = (key, ms) => knex("app_webhook_calls").where({ workspace_id: workspaceId, dedupe_key: key })
    .update({ received_at: knex.raw("received_at - make_interval(secs => ? / 1000.0)", [ms]) });
  /** The database's clock now, as ISO text. */
  const databaseNow = async () => (await knex.raw("select now() as now")).rows[0].now.toISOString();
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  // Removing the app and bringing it back, as an owner does (D-149); its chats are another feature's.
  const chats = { putAwayAppChats: async () => {}, bringBackAppChats: async () => {} };
  const removal = createAppRemoval({ resources, systemContext, records: { chats }, apps });
  const manager = { actor: owner, canManage: true };
  const remove = () => removal.remove(manager, "hooks", options);
  const bringBack = () => removal.bringBack(manager, "hooks", options);
  return { knex, ownWebhooks, scripts, webhooks, press, pushes, valuesOf, calls, seed, earlier, databaseNow, clock, watches, appId, pushTable, registry, owner, options, home, resources, systemContext, gate, remove, bringBack };
}

test("a call becomes one record of the named table: its body, its headers but a cookie, an authorization or a sender's credential, and when it came, written as the webhook", async (context) => {
  const { ownWebhooks, knex, webhooks, press, pushes, valuesOf, calls, databaseNow, appId, pushTable } = await setup(context, "apps-webhooks-call");
  const address = await press("open");
  assert.match(address, /^https:\/\/copy\.test\/api\/hooks\/\d+\.[\w-]{43}$/u);
  assert.equal(await press("open"), address, "opening it again answers the same address");
  const [row] = await ownWebhooks().select("*");
  assert.ok(!JSON.stringify(row).includes(tokenOf(address).split(".")[1]), "its seal is never stored");

  // A body naming the table's own fields sets none of them: a call is only its body, headers and when it came.
  const headers = { "Content-Type": "application/json", "x-request-id": "r-1", cookie: "session=secret", authorization: "Bearer x", "x-api-token": "t",
    "x-api-key": "s3cret", "x-hub-signature-256": "sha256=ab", "x-shopify-hmac-sha256": "cd", "x-webhook-secret": "ef", "x-auth-password": "gh" };
  const call = { token: tokenOf(address), headers, body: { changed: "event-7", seen: true, batch: 9 } };
  const before = await databaseNow();
  assert.deepEqual(await webhooks.receive(call), { statusCode: 202, answer: { received: true } });
  const after = await databaseNow();
  const [record] = await pushes();
  const [kept] = await calls();
  assert.deepEqual(valuesOf(record), {
    body: '{"changed":"event-7","seen":true,"batch":9}',
    headers: '{"content-type":"application/json","x-request-id":"r-1"}',
    received: kept.at,
    seen: null,
    batch: null
  });
  assert.ok(before <= kept.at && kept.at <= after, `came at ${kept.at}, on the database's clock (${before} to ${after}), not the server's`);
  const audit = await knex("audit_events").where({ table_id: pushTable.id, record_id: String(record.id) }).select("action", "actor", "via");
  assert.deepEqual(audit, [{ action: "create", actor: { type: "system", id: null, name: "Webhook google" }, via: { kind: "webhook", appId, webhook: "google" } }]);
});

test("a call its service repeats is answered 200 and recorded once, by its delivery key or else its body", async (context) => {
  const { webhooks, press, pushes, calls } = await setup(context, "apps-webhooks-repeat");
  const token = tokenOf(await press("open"));
  const receive = (headers, body) => webhooks.receive({ token, headers, body });
  const google = { "x-goog-channel-id": "ch-1", "x-goog-message-number": "4" };
  for (const [headers, body] of [[google, ""], [{ "x-github-delivery": "d-1" }, { a: 1 }], [{}, { plain: true }]]) {
    assert.deepEqual(await receive(headers, body), { statusCode: 202, answer: { received: true } });
    assert.deepEqual(await receive(headers, typeof body === "string" ? body : { ...body }), { statusCode: 200, answer: { received: true, repeat: true } });
  }
  assert.deepEqual(await receive({ ...google, "x-goog-message-number": "5" }, ""), { statusCode: 202, answer: { received: true } }, "the channel's next message");
  assert.equal((await pushes()).length, 4);
  assert.deepEqual((await calls()).map((call) => call.key), [
    "goog:ch-1:4",
    "id:d-1",
    "sha256:459eba08d0277da2a2e8aad6c11c0ebd36039f016f5f8b1b975dd2ba9d2fc3e9",
    "goog:ch-1:5"
  ]);
});

test("the same call arriving at once on two servers is recorded once, the other answered as a repeat", async (context) => {
  const { webhooks, press, pushes, calls, resources, systemContext, gate, clock } = await setup(context, "apps-webhooks-at-once");
  const token = tokenOf(await press("open"));
  const other = createAppWebhooks({ resources, systemContext, gate, env: ENV, now: () => new Date(clock.at) });
  const call = { token, headers: { "x-request-id": "r-9" }, body: { n: 1 } };
  const answers = await Promise.all([webhooks.receive(call), other.receive({ ...call })]);
  assert.deepEqual(answers.map((answer) => answer.statusCode).sort(), [200, 202]);
  assert.deepEqual(answers.find((answer) => answer.statusCode === 200).answer, { received: true, repeat: true });
  assert.equal((await pushes()).length, 1);
  assert.deepEqual((await calls()).map((kept) => kept.key), ["id:r-9"]);
});

test("the app's watching job takes the calls that came together in one run", async (context) => {
  const { knex, scripts, webhooks, press, pushes, valuesOf, watches } = await setup(context, "apps-webhooks-job");
  const token = tokenOf(await press("open"));
  for (const n of [1, 2]) await webhooks.receive({ token, headers: {}, body: { n } });
  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  assert.deepEqual((await pushes()).map((record) => [valuesOf(record).seen, valuesOf(record).batch]), [[true, 2], [true, 2]]);
});

test("a wrong, renewed or closed address, another copy's seal, a table without a body, a call too large: refused, and nothing recorded", async (context) => {
  const { webhooks, press, pushes, calls, resources, systemContext, gate } = await setup(context, "apps-webhooks-refused");
  const first = await press("open");
  const call = (token, body = { n: 1 }, by = webhooks) => by.receive({ token, headers: {}, body });
  const [id, seal] = tokenOf(first).split(".");
  await assert.rejects(call(`${id}.${seal.slice(0, -2)}AA`), NOT_FOUND, "a wrong seal");
  await assert.rejects(call(`${Number(id) + 1000}.${seal}`), NOT_FOUND, "another address's id");
  await assert.rejects(call(`${id}.${seal}.x`), NOT_FOUND, "more after the seal");
  await assert.rejects(call("nonsense"), NOT_FOUND);
  const renewed = await press("renew");
  assert.notEqual(renewed, first);
  await assert.rejects(call(tokenOf(first)), NOT_FOUND, "the old address answers no more");
  // The same address sealed by another copy, whose session secret is its own.
  const another = createAppWebhooks({ resources, systemContext, gate, env: { ...ENV, AUTH_LOCAL_SESSION_SECRET: "another copy's secret" } });
  await assert.rejects(call(tokenOf(renewed), { n: 1 }, another), NOT_FOUND, "another copy's seal");
  assert.equal((await call(tokenOf(renewed))).statusCode, 202);
  await assert.rejects(call(tokenOf(renewed), { text: "x".repeat(300 * 1024) }), refused(413, "This call is too large for a webhook.", "apps_webhook_too_large"));
  assert.equal(await press("close"), true);
  await assert.rejects(call(tokenOf(renewed)), NOT_FOUND, "closed");
  await assert.rejects(press("open", { table: "notes" }), { message: 'Something went wrong in “The open button”: Notes needs a "body" field (long text) for a webhook\'s calls' });
  assert.equal((await pushes()).length, 1);
  assert.equal((await calls()).length, 1);
});

// A removed app's addresses are closed (the owner, 2 Dec 2026): its job no longer takes calls (D-149), so a call is
// refused as a closed address is, and nothing of it kept.
test("a removed app's address refuses calls as a closed one does, and keeps nothing of them", async (context) => {
  const { webhooks, press, pushes, calls, remove } = await setup(context, "apps-webhooks-removed");
  const token = tokenOf(await press("open"));
  await remove();
  await assert.rejects(webhooks.receive({ token, headers: {}, body: { n: 1 } }), NOT_FOUND);
  assert.deepEqual([(await pushes()).length, (await calls()).length], [0, 0]);
});

test("an app brought back takes calls at its address again, as it was", async (context) => {
  const { webhooks, press, pushes, remove, bringBack, valuesOf } = await setup(context, "apps-webhooks-back");
  const token = tokenOf(await press("open"));
  await remove();
  await bringBack();
  assert.deepEqual(await webhooks.receive({ token, headers: {}, body: { n: 2 } }), { statusCode: 202, answer: { received: true } });
  assert.deepEqual((await pushes()).map((record) => valuesOf(record).body), ['{"n":2}']);
});

test("an address opens only on a table anyone may add to: never a private one or one that is each person's own", async (context) => {
  const { press, registry, owner, options } = await setup(context, "apps-webhooks-private");
  await registry.createTable(owner, { key: "secrets", fields: [{ key: "body", type: "longtext" }] }, options);
  await registry.chooseAccess(owner, "secrets", { read: "everyone", change: "managers" }, options);
  await registry.createTable(owner, { key: "mine", personal: true, fields: [{ key: "body", type: "longtext" }] }, options);
  await assert.rejects(press("open", { table: "secrets" }), { message: "Something went wrong in “The open button”: Secrets is private: a webhook's calls come from no one in the home, so only a table everyone may change takes them" });
  await assert.rejects(press("open", { table: "mine" }), { message: "Something went wrong in “The open button”: Mine is each person's own: a webhook's calls come from no one in the home, so only a table everyone may change takes them" });
});

test("a draft's preview never opens an address: webhooks are the live app's", async (context) => {
  const { ownWebhooks, scripts, appId, options } = await setup(context, "apps-webhooks-practice");
  const practice = { changes: [], simulated: [] };
  await assert.rejects(
    scripts.runNamed("action", appId, "open", {}, { kind: "button" }, { practice }, options),
    { message: "Something went wrong in “The open button”: webhooks open only in the live app, never on practice data" }
  );
  assert.deepEqual(await ownWebhooks().select("id"), []);
});

test("a call the table refuses is kept nowhere, so its service's retry is taken once the table allows it", async (context) => {
  const { webhooks, press, pushes, calls } = await setup(context, "apps-webhooks-rule", { rule: true });
  const token = tokenOf(await press("open"));
  const spam = { token, headers: { "x-request-id": "s-1" }, body: "spam" };
  const ruleRefused = refused(400, "No spam here.", "apps_rule_refused");
  await assert.rejects(webhooks.receive(spam), ruleRefused);
  await assert.rejects(webhooks.receive(spam), ruleRefused, "its retry is no repeat: it was never recorded");
  assert.deepEqual([(await pushes()).length, (await calls()).length], [0, 0]);
  assert.deepEqual(await webhooks.receive({ ...spam, body: "ham" }), { statusCode: 202, answer: { received: true } }, "the same delivery, now allowed");
  assert.deepEqual((await calls()).map((call) => call.key), ["id:s-1"]);
});

test("an address takes 60 calls a minute on the database's clock: the 61st is refused and kept nowhere, and a call out of the minute frees its place", async (context) => {
  const { ownWebhooks, webhooks, press, pushes, calls, seed, earlier } = await setup(context, "apps-webhooks-minute");
  const token = tokenOf(await press("open"));
  const [{ id: webhookId }] = await ownWebhooks().select("id");
  // 59 calls in the half minute before, two a second.
  await seed(webhookId, WEBHOOK_LIMITS.minute - 1, 500);
  const call = (n) => webhooks.receive({ token, headers: { "x-request-id": `flood-${n}` }, body: { n } });
  assert.equal((await call(60)).statusCode, 202);
  await assert.rejects(call(61), BUSY);
  assert.deepEqual([(await pushes()).length, (await calls()).length], [1, 60]);
  // The oldest, 29.5 s ago, moved 31 s back: it's out of the minute, and the 61st takes its place; the 62nd doesn't.
  await earlier(`seeded:${WEBHOOK_LIMITS.minute - 1}`, 31_000);
  assert.equal((await call(61)).statusCode, 202);
  await assert.rejects(call(62), BUSY);
});

test("calls that come at once past the minute's 60, as on several servers, are counted one after another: one is taken, the rest refused", async (context) => {
  const { ownWebhooks, webhooks, press, pushes, calls, seed } = await setup(context, "apps-webhooks-together");
  const token = tokenOf(await press("open"));
  const [{ id: webhookId }] = await ownWebhooks().select("id");
  await seed(webhookId, WEBHOOK_LIMITS.minute - 1, 1000);
  // Four calls at once, each on its own connection, as four servers would take them.
  const answers = await Promise.allSettled([1, 2, 3, 4].map((n) => webhooks.receive({ token, headers: { "x-request-id": `together-${n}` }, body: { n } })));
  assert.deepEqual(answers.map((answer) => answer.status === "fulfilled" ? answer.value.statusCode : answer.reason.code).sort(), [202, "apps_webhook_busy", "apps_webhook_busy", "apps_webhook_busy"]);
  assert.deepEqual([(await pushes()).length, (await calls()).length], [1, WEBHOOK_LIMITS.minute]);
});

test("an address takes 2,000 calls a day on the database's clock, each read the same few times however many came before, and a call out of the day frees its place", async (context) => {
  const { ownWebhooks, webhooks, press, calls, seed, earlier, home } = await setup(context, "apps-webhooks-day");
  const token = tokenOf(await press("open"));
  const [{ id: webhookId }] = await ownWebhooks().select("id");
  const call = (n) => webhooks.receive({ token, headers: { "x-request-id": `day-${n}` }, body: { n } });
  const { answer: { statusCode: first }, queries: statementsOfFirst } = await queriesAndAnswer(home.knex, () => call(1));
  assert.equal(first, 202);
  // 1,998 calls before it in the day, two a minute.
  await seed(webhookId, WEBHOOK_LIMITS.day - 2, 30_000);
  const { answer: { statusCode: last }, queries: statementsOfLast } = await queriesAndAnswer(home.knex, () => call(2000));
  assert.deepEqual([last, statementsOfLast], [202, statementsOfFirst], "the 2,000th call reads as often as the first");
  await assert.rejects(call(2001), BUSY);
  assert.equal((await calls()).length, WEBHOOK_LIMITS.day);
  // The oldest, 1,998 half minutes ago, moved back past a day: it's out of the day, and the 2,001st takes its place.
  await earlier(`seeded:${WEBHOOK_LIMITS.day - 2}`, DAY - (WEBHOOK_LIMITS.day - 2) * 30_000 + 60_000);
  assert.equal((await call(2001)).statusCode, 202);
  await assert.rejects(call(2002), BUSY);
});

test("calls are kept 30 days on the database's clock: old scripts' runs' prune removes those older", async (context) => {
  const { ownWebhooks, scripts, press, calls, seed } = await setup(context, "apps-webhooks-prune");
  await press("open");
  const [{ id: webhookId }] = await ownWebhooks().select("id");
  // One call a minute short of 30 days ago, one a minute past them.
  await seed(webhookId, 2, 120_000, 30 * DAY - 60_000);
  await scripts.prune();
  assert.deepEqual((await calls()).map((call) => call.key), ["seeded:1"]);
});

// A record the table's own fields refuse, as a rule's refusal above: the call is kept nowhere either.
test("a call missing a field its table requires is kept nowhere, so its service's retry is tried again, not answered as a repeat", async (context) => {
  const { webhooks, press, pushes, calls, registry, owner, options } = await setup(context, "apps-webhooks-retry");
  const token = tokenOf(await press("open"));
  // The table now needs a field no call fills: the record is refused.
  await registry.addField(owner, "pushes", { key: "source", type: "text", required: true }, options);
  const call = () => webhooks.receive({ token, headers: { "x-request-id": "retry-1" }, body: { n: 1 } });
  const required = refused(400, "Source is required.", "apps_field_required");
  await assert.rejects(call(), required);
  await assert.rejects(call(), required, "tried again, never answered as a repeat");
  assert.deepEqual([(await pushes()).length, (await calls()).length], [0, 0]);
});

// A channel's token (D-217, the security pass): made by the server from its random source, so the one Google echoes on
// each notice can't be worked out from the clock, as a script's Math.random() can.
test("a script's tokens come from the server's random source: long, and unrelated to each other or the clock", async (context) => {
  const { press } = await setup(context, "apps-webhooks-tokens");
  const [first, second] = await press("tokens");
  for (const token of [first, second]) assert.match(token, /^[\w-]{32}$/u, "24 random bytes, base64url");
  assert.notEqual(first, second, "made in the same moment, still unrelated");
});

// Microsoft Graph checks an Outlook calendar's address before it sends notices (D-246): only an open address of that
// kind (an app's `calendar_outlook`) has the check's code back, as it came; any other address, a wrong seal, a closed
// address, an empty code or one past 1,024 characters is refused, and a check is never a call.
test("Microsoft's check has its code back only from an open Outlook calendar address, and is never recorded", async (context) => {
  const { webhooks, press, pushes, calls, appId, options, gate } = await setup(context, "apps-webhooks-check");
  const tableFor = async (key) => (await gate.tableFor(String(key), options)).table;
  const outlookHook = webhooks.forRun({ options }, { appId }, tableFor);
  const outlook = tokenOf(await outlookHook("address", ["calendar_outlook", { table: "pushes" }]));
  const google = tokenOf(await press("open"));
  assert.equal(await webhooks.echoCheck(outlook, "Validation: Token 1"), "Validation: Token 1");
  assert.equal(await webhooks.echoCheck(outlook, "x".repeat(1024)), "x".repeat(1024));
  await assert.rejects(webhooks.echoCheck(google, "Validation: Token 1"), NOT_FOUND, "an address of another kind");
  const [id, seal] = outlook.split(".");
  await assert.rejects(webhooks.echoCheck(`${id}.${seal.slice(0, -2)}AA`, "Validation: Token 1"), NOT_FOUND, "a wrong seal");
  const notACode = refused(400, "That check's code isn't one a webhook answers.", "apps_webhook_check");
  await assert.rejects(webhooks.echoCheck(outlook, ""), notACode);
  await assert.rejects(webhooks.echoCheck(outlook, "x".repeat(1025)), notACode);
  await outlookHook("close", ["calendar_outlook"]);
  await assert.rejects(webhooks.echoCheck(outlook, "Validation: Token 1"), NOT_FOUND, "a closed address");
  assert.deepEqual([(await pushes()).length, (await calls()).length], [0, 0]);
});
