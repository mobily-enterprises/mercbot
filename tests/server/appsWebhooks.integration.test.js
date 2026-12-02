import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { WEBHOOK_LIMITS, createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";

// Webhooks for apps (D-213): a script opens an address for another service; each call becomes one record in the table
// the script named, which the app's watching job takes, never a bot or the AI; repeats, closed or wrong addresses, calls
// too large and calls past the limits are answered without a record.

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "webhook test secret" });
const tokenOf = (address) => address.split("/api/hooks/")[1];

async function setup(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { knex, userId, options } = home;
  let scripts = null;
  const parts = appsParts(home, { trustMs: Infinity, beforeSave: (...args) => scripts.beforeSave(...args) });
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = parts;
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env: ENV });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env: ENV, homeBots: async () => [], webhooks });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "pushes", fields: [{ key: "body", type: "longtext" }, { key: "headers", type: "longtext" }, { key: "seen", type: "yesno" }] }, options);
  await registry.createTable(owner, { key: "notes", fields: [{ key: "text", type: "text" }] }, options);
  await apps.createApp(owner, { name: "Hooks" }, options);
  const save = async (script) => assert.deepEqual((await scripts.save(owner, "hooks", script, options)).errors, []);
  const action = (key, code, answers) => ({ key, kind: "action", summary: `The ${key} button`, code, tests: [{ name: "runs", input: {}, webhooks: answers, expect: Object.values(answers)[0] }] });
  await save(action("open", 'async function main(input) { return await webhooks.address("google", { table: input.table || "pushes" }) }', { address: "https://copy.test/api/hooks/1.x" }));
  await save(action("renew", 'async function main() { return await webhooks.renew("google") }', { renew: "https://copy.test/api/hooks/1.y" }));
  await save(action("close", 'async function main() { return await webhooks.close("google") }', { close: true }));
  // The app's watching job: what a webhook's calls are for, run as any job is (D-131).
  const code = 'async function main(input) { for (const change of input.changes) await records.update("pushes", change.record.id, { seen: true }); return input.changes.length; }';
  await save({ key: "take_pushes", kind: "job", summary: "Takes new pushes", code, settings: { watch: { table: "pushes", on: "create" } }, tests: [{ name: "none", input: { changes: [] }, expect: 0 }] });
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "hooks", {}, options);
  const appId = (await apps.find("hooks", options)).id;
  const press = (key, input = {}) => scripts.runNamed("action", appId, key, input, { kind: "button" }, null, options);
  const pushes = async () => (await gate.read(home.ctx(owner), "pushes", { page: { size: 200, number: 1 } })).records;
  const field = async (key) => (await registry.loadTables(options)).find((table) => table.key === "pushes").fields.find((entry) => entry.key === key).id;
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  return { knex, scripts, webhooks, press, pushes, field, watches, owner, home, registry };
}

test("a call to an opened address becomes one record in the named table, which the app's watching job takes", async (context) => {
  const { knex, scripts, webhooks, press, pushes, field, watches } = await setup(context, "apps-webhooks-call");
  const address = await press("open");
  assert.match(address, /^https:\/\/copy\.test\/api\/hooks\/\d+\.[\w-]{40,}$/u);
  assert.equal(await press("open"), address, "opening it again answers the same address");
  const [row] = await knex("app_webhooks").select("*");
  assert.ok(!JSON.stringify(row).includes(tokenOf(address).split(".")[1]), "its seal is never stored");

  const call = { token: tokenOf(address), headers: { "content-type": "application/json", "x-request-id": "r-1", cookie: "session=secret", authorization: "Bearer x" }, body: { changed: "event-7" } };
  assert.deepEqual(await webhooks.receive(call), { statusCode: 202, answer: { received: true } });
  const [record] = await pushes();
  assert.equal(record[await field("body")], '{"changed":"event-7"}');
  assert.deepEqual(JSON.parse(record[await field("headers")]), { "content-type": "application/json", "x-request-id": "r-1" }, "never a cookie or an authorization");
  assert.deepEqual(await webhooks.receive(call), { statusCode: 200, answer: { received: true, repeat: true } }, "a repeat");
  assert.equal((await pushes()).length, 1, "recorded once");

  await earlierTransactionsEnded(knex);
  await scripts.runDue({ matchChanges: watches.matchChanges });
  assert.equal((await pushes())[0][await field("seen")], true, "the app's job took the call");
});

test("a wrong, renewed or closed address, a table without a body, a call too large: refused, and nothing recorded", async (context) => {
  const { webhooks, press, pushes } = await setup(context, "apps-webhooks-refused");
  const first = await press("open");
  const refused = (status) => (error) => error.statusCode === status;
  const call = (token, body = { n: 1 }) => webhooks.receive({ token, headers: {}, body });
  const [id, seal] = tokenOf(first).split(".");
  await assert.rejects(call(`${id}.${seal.slice(0, -2)}AA`), refused(404), "a wrong seal");
  await assert.rejects(call(`${Number(id) + 1000}.${seal}`), refused(404), "another address's id");
  await assert.rejects(call("nonsense"), refused(404));
  const renewed = await press("renew");
  assert.notEqual(renewed, first);
  await assert.rejects(call(tokenOf(first)), refused(404), "the old address answers no more");
  assert.equal((await call(tokenOf(renewed))).statusCode, 202);
  await assert.rejects(call(tokenOf(renewed), { text: "x".repeat(300 * 1024) }), refused(413));
  assert.equal(await press("close"), true);
  await assert.rejects(call(tokenOf(renewed)), refused(404), "closed");
  await assert.rejects(press("open", { table: "notes" }), /needs a "body" field/u);
  assert.equal((await pushes()).length, 1);
});

test("a flood stops at the address's limit, and a call reads the same few times however many came before", async (context) => {
  const { webhooks, press, pushes, home } = await setup(context, "apps-webhooks-flood");
  const token = tokenOf(await press("open"));
  const call = (n) => webhooks.receive({ token, headers: { "x-request-id": `flood-${n}` }, body: { n } });
  const reads = (n) => queriesDuring(home.knex, () => call(n));
  const first = await reads(0);
  const answers = [];
  let late = 0;
  for (let n = 1; n < WEBHOOK_LIMITS.minute + 10; n += 1) {
    if (n === WEBHOOK_LIMITS.minute - 1) late = await reads(n);
    else answers.push(await call(n).then((answer) => answer.statusCode, (error) => error.statusCode));
  }
  assert.equal(late, first, "the 59th call reads as often as the first");
  assert.equal(answers.filter((status) => status === 202).length, WEBHOOK_LIMITS.minute - 2);
  assert.equal(answers.filter((status) => status === 429).length, 10, "the rest refused, none recorded");
  assert.equal((await pushes()).length, WEBHOOK_LIMITS.minute);
  await assert.rejects(call(999), (error) => error.statusCode === 429);
});

test("a call whose record can't be made isn't kept, so the service's retry is taken, not refused as a repeat", async (context) => {
  const { webhooks, press, pushes, registry, owner, home } = await setup(context, "apps-webhooks-retry");
  const token = tokenOf(await press("open"));
  // The table now needs a field no call fills: the record is refused.
  await registry.addField(owner, "pushes", { key: "source", type: "text", required: true }, home.options);
  const call = () => webhooks.receive({ token, headers: { "x-request-id": "retry-1" }, body: { n: 1 } });
  await assert.rejects(call(), (error) => error.statusCode === 400);
  await assert.rejects(call(), (error) => error.statusCode === 400, "tried again, never answered as a repeat");
  assert.equal(await home.knex("app_webhook_calls").count({ n: "*" }).first().then((row) => Number(row.n)), 0);
  assert.equal((await pushes()).length, 0);
});
