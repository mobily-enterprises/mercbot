import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { planOf, statementsDuring } from "../support/queryCount.mjs";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";

// An app webhook's call at a realistic size (the data pass, 6 Dec 2026): each statement a call sends reads through the
// index made for it (20261221120000_app_webhooks.cjs), with an address that took its day's 2,000 calls beside another
// address's 2,000 and calls 30 days old: its address by id, its limits' counts by (webhook_id, received_at), its repeat
// by (webhook_id, dedupe_key), and the 30 days' prune by received_at. appsWebhooks.integration.test.js counts the
// statements (the 2,000th call reads as often as the first); this reads their plans.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "webhook plans secret" });
const START = Date.parse("2026-12-02T09:00:00.000Z");
const DAY = 86_400_000;

test("a webhook call's reads and the 30 days' prune each use the index made for them, beside thousands of calls", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-webhook-plans" });
  const { knex, userId, workspaceId, options } = home;
  const { resources, registry, gate, apps, systemContext } = appsParts(home, { trustMs: Infinity });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env: ENV, now: () => new Date(START) });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "pushes", fields: [{ key: "body", type: "longtext" }] }, options);
  const app = await apps.createApp(owner, { name: "Hooks" }, options);
  const tableFor = async (key) => (await gate.tableFor(String(key), options)).table;
  const open = webhooks.forRun({ options }, { appId: app.id }, tableFor);
  const address = await open("address", ["google", { table: "pushes" }]);
  await open("address", ["github", { table: "pushes" }]);
  const hooks = Object.fromEntries((await knex("app_webhooks").where({ app_id: app.id }).select("id", "name")).map((row) => [row.name, row.id]));
  // Each address's 1,999 calls in the last day, one each 40 seconds, and 1,000 calls a month old.
  const seed = (webhookId, prefix, count, spacing, newest) => knex.raw(
    `insert into app_webhook_calls (workspace_id, webhook_id, dedupe_key, received_at)
     select ?, ?, ? || n, to_timestamp((?::bigint - (n - 1) * ?::bigint) / 1000.0) from generate_series(1, ?) as n`,
    [workspaceId, webhookId, prefix, newest, spacing, count]
  );
  for (const [name, id] of Object.entries(hooks)) {
    await seed(id, `${name}-day:`, 1999, 40_000, START - 1000);
    await seed(id, `${name}-old:`, 1000, 60_000, START - 31 * DAY);
  }
  await knex.raw("analyze app_webhook_calls");
  await knex.raw("analyze app_webhooks");

  const token = address.split("/api/hooks/")[1];
  const reads = await statementsDuring(knex, () => webhooks.receive({ token, headers: { "x-request-id": "plan-1" }, body: { n: 1 } }), /^\s*select[\s\S]*"app_webhook/iu);
  const plans = [];
  for (const statement of reads) plans.push(await planOf(knex, statement));
  const using = (pattern) => plans.filter((plan) => pattern.test(plan.sql)).map((plan) => [...plan.indexes].sort());
  // The address, by its id (apps joined for a live app's), and again by its id as the call is kept (the write checks the
  // address is the home's).
  assert.deepEqual(using(/from "app_webhooks"/u), [["app_webhooks_pkey", "apps_pkey"], ["app_webhooks_pkey"]]);
  // The minute's and the day's counts, each a range of the address's own calls, then the repeat's key.
  assert.deepEqual(using(/count\(\*\)[\s\S]*from "app_webhook_calls"/u), [["ix_app_webhook_calls_recent"], ["ix_app_webhook_calls_recent"]]);
  assert.deepEqual(using(/^select (?![\s\S]*count\(\*\))[\s\S]*from "app_webhook_calls"/u), [["app_webhook_calls_webhook_id_dedupe_key_key"]]);
  // The day's count (planned once this call is kept) reads the address's 2,000 calls of the day, never the other
  // address's or its 1,000 old ones: at most those rows twice (an index's and its table's, in a bitmap scan).
  const [, day] = plans.filter((plan) => /count\(\*\)/u.test(plan.sql));
  assert.ok(day.rowsRead <= 2 * 2000, `the day's count read ${day.rowsRead} rows`);

  // The prune reads the calls past their 30 days by received_at alone, a batch of ids at a time: the 2,000 old ones, never
  // the day's. Its read is planned once the old calls are back as they were, the ones it deleted vacuumed out of the
  // index (planOf rolls its own run back).
  const pruned = await statementsDuring(knex, () => webhooks.prune({ context: systemContext("prune") }), /"app_webhook_calls"/u);
  for (const [name, id] of Object.entries(hooks)) await seed(id, `${name}-old:`, 1000, 60_000, START - 31 * DAY);
  await knex.raw("vacuum analyze app_webhook_calls");
  const prune = await planOf(knex, pruned.find((statement) => /^\s*select/iu.test(statement.sql)));
  assert.deepEqual([...prune.indexes], ["ix_app_webhook_calls_received"]);
  assert.ok(prune.rowsRead <= 2 * 2000, `the prune read ${prune.rowsRead} rows`);
});
