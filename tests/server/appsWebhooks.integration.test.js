import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { WEBHOOK_LIMITS, createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createAppRemoval } from "../../packages/apps/src/server/appRemoval.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// Webhooks for apps (D-213): a script opens an address for another service; each call becomes one record in the table
// the script named, which the app's watching job takes, never a bot or the AI; repeats, closed or wrong addresses, calls
// too large and calls past the limits are answered without a record. The limits and the 30 days calls are kept run on
// the server's clock, which these tests move.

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

async function setup(context, slug, { rule = false } = {}) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { knex, userId, workspaceId, options } = home;
  let scripts = null;
  const parts = appsParts(home, { trustMs: Infinity, rules: () => scripts });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  const clock = { at: START };
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env: ENV, now: () => new Date(clock.at) });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: ENV, homeBots: async () => [], webhooks });
  cleanup.after(() => scripts.close());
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
  const calls = async () => (await knex("app_webhook_calls").select("dedupe_key", "received_at").orderBy("id"))
    .map((row) => ({ key: row.dedupe_key, at: row.received_at.toISOString() }));
  // Calls an address took before, as its own calls leave them: `count` of them, the newest `spacing` ms before the
  // clock and each `spacing` before the next.
  const seed = (webhookId, count, spacing, newest = clock.at - spacing) =>
    knex.raw(
      `insert into app_webhook_calls (workspace_id, webhook_id, dedupe_key, received_at)
       select ?, ?, 'seeded:' || n, to_timestamp((?::bigint - (n - 1) * ?::bigint) / 1000.0) from generate_series(1, ?) as n`,
      [workspaceId, webhookId, newest, spacing, count]
    );
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  // Removing the app and bringing it back, as an owner does (D-149); its chats are another feature's.
  const chats = { putAwayAppChats: async () => {}, bringBackAppChats: async () => {} };
  const removal = createAppRemoval({ resources, systemContext, records: { chats }, apps });
  const manager = { actor: owner, canManage: true };
  const remove = () => removal.remove(manager, "hooks", options);
  const bringBack = () => removal.bringBack(manager, "hooks", options);
  return { knex, scripts, webhooks, press, pushes, valuesOf, calls, seed, clock, watches, appId, pushTable, registry, owner, options, home, resources, systemContext, gate, remove, bringBack };
}

test("a call becomes one record of the named table: its body, its headers but a cookie or authorization, and when it came, written as the webhook", async (context) => {
  const { knex, webhooks, press, pushes, valuesOf, appId, pushTable } = await setup(context, "apps-webhooks-call");
  const address = await press("open");
  assert.match(address, /^https:\/\/copy\.test\/api\/hooks\/\d+\.[\w-]{43}$/u);
  assert.equal(await press("open"), address, "opening it again answers the same address");
  const [row] = await knex("app_webhooks").select("*");
  assert.ok(!JSON.stringify(row).includes(tokenOf(address).split(".")[1]), "its seal is never stored");

  // A body naming the table's own fields sets none of them: a call is only its body, headers and when it came.
  const headers = { "Content-Type": "application/json", "x-request-id": "r-1", cookie: "session=secret", authorization: "Bearer x", "x-api-token": "t" };
  const call = { token: tokenOf(address), headers, body: { changed: "event-7", seen: true, batch: 9 } };
  assert.deepEqual(await webhooks.receive(call), { statusCode: 202, answer: { received: true } });
  const [record] = await pushes();
  assert.deepEqual(valuesOf(record), {
    body: '{"changed":"event-7","seen":true,"batch":9}',
    headers: '{"content-type":"application/json","x-request-id":"r-1"}',
    received: "2026-12-02T09:00:00.000Z",
    seen: null,
    batch: null
  });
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
  const { knex, scripts, appId, options } = await setup(context, "apps-webhooks-practice");
  const practice = { changes: [], simulated: [] };
  await assert.rejects(
    scripts.runNamed("action", appId, "open", {}, { kind: "button" }, { practice }, options),
    { message: "Something went wrong in “The open button”: webhooks open only in the live app, never on practice data" }
  );
  assert.deepEqual(await knex("app_webhooks").select("id"), []);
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

test("an address takes 60 calls a minute on the server's clock: the 61st is refused and kept nowhere, and the next minute takes calls again", async (context) => {
  const { webhooks, press, pushes, calls, seed, clock, knex } = await setup(context, "apps-webhooks-minute");
  const token = tokenOf(await press("open"));
  const [{ id: webhookId }] = await knex("app_webhooks").select("id");
  // 59 calls in the minute before, one a second.
  await seed(webhookId, WEBHOOK_LIMITS.minute - 1, 1000);
  const call = (n) => webhooks.receive({ token, headers: { "x-request-id": `flood-${n}` }, body: { n } });
  assert.equal((await call(60)).statusCode, 202);
  await assert.rejects(call(61), BUSY);
  assert.deepEqual([(await pushes()).length, (await calls()).length], [1, 60]);
  assert.deepEqual((await calls()).at(-1), { key: "id:flood-60", at: "2026-12-02T09:00:00.000Z" }, "kept at the server's time");
  // A second later than a minute after the oldest, that one is out of the minute.
  clock.at += 1001;
  assert.equal((await call(61)).statusCode, 202);
});

test("an address takes 2,000 calls a day, each read the same few times however many came before, and the next day takes calls again", async (context) => {
  const { webhooks, press, calls, seed, clock, knex, home } = await setup(context, "apps-webhooks-day");
  const token = tokenOf(await press("open"));
  const [{ id: webhookId }] = await knex("app_webhooks").select("id");
  const call = (n) => webhooks.receive({ token, headers: { "x-request-id": `day-${n}` }, body: { n } });
  const { answer: { statusCode: first }, queries: statementsOfFirst } = await queriesAndAnswer(home.knex, () => call(1));
  assert.equal(first, 202);
  // 1,998 calls before it in the day, two a minute.
  await seed(webhookId, WEBHOOK_LIMITS.day - 2, 30_000);
  const { answer: { statusCode: last }, queries: statementsOfLast } = await queriesAndAnswer(home.knex, () => call(2000));
  assert.deepEqual([last, statementsOfLast], [202, statementsOfFirst], "the 2,000th call reads as often as the first");
  await assert.rejects(call(2001), BUSY);
  assert.equal((await calls()).length, WEBHOOK_LIMITS.day);
  // A day after the oldest, it's out of the day.
  clock.at = START - (WEBHOOK_LIMITS.day - 2) * 30_000 + DAY + 1;
  assert.equal((await call(2001)).statusCode, 202);
});

test("calls are kept 30 days on the server's clock: old scripts' runs' prune removes those older", async (context) => {
  const { scripts, press, calls, seed, clock, knex } = await setup(context, "apps-webhooks-prune");
  await press("open");
  const [{ id: webhookId }] = await knex("app_webhooks").select("id");
  // One call 30 days and a millisecond before, one exactly 30 days before.
  await seed(webhookId, 2, 1, clock.at - 30 * DAY);
  await scripts.prune();
  assert.deepEqual(await calls(), [{ key: "seeded:1", at: "2026-11-02T09:00:00.000Z" }]);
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
