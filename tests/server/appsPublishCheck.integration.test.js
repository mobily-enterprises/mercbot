import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";

// A copy built on Mercbot may refuse what a home publishes beyond itself (`mercbot.publish-check`, D-267), as a host
// does for a home it took down: the apps feature asks it before an app's webhook takes a call and before a linked
// calendar's notice brings its turn forward. Here the apps feature runs as the server starts it, given a check that
// refuses one home; the other home's calls go through as before. Without a check (every other apps test) nothing is
// asked and everything goes through.

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "publish check test secret" });
const WEBHOOK_REFUSED = { status: 403, body: { error: "This webhook isn't taking calls.", code: "apps_webhook_refused" }, location: null };
const NOTICE_REFUSED = { status: 403, body: { error: "This calendar isn't taking notices.", code: "apps_layer_hook_refused" }, location: null };
const FUTURE = "2099-01-01T00:00:00.000Z";

/** A host's check that refuses the homes in `refused`, keeping what it was asked. */
function hostCheck() {
  const check = {
    asked: [],
    refused: new Set(),
    async mayPublish(item) {
      check.asked.push(item);
      return check.refused.has(item.workspaceId) ? { ok: false, message: "This home was taken down for breaking the rules." } : { ok: true };
    }
  };
  return check;
}

/**
 * A home with the apps feature started on `check`, an app whose button opens its Outlook calendar's webhook address
 * (whose service checks it first), and one linked calendar on the layers' schedule, its turn far away.
 */
async function homeWith(cleanup, slug, check) {
  const home = await appsHome(cleanup, { slug, env: ENV, extras: { inputs: { "mercbot.publish-check": check } } });
  const { knex, apps, options, userId, workspaceId } = home;
  const owner = { type: "person", id: userId, name: "Pat" };
  await apps.registry.createTable(owner, { key: "pushes", fields: [{ key: "body", type: "longtext" }] }, options);
  await apps.apps.createApp(owner, { name: "Hooks" }, options);
  const code = 'async function main() { return await webhooks.address("calendar_outlook", { table: "pushes" }) }';
  const tests = [{ name: "opens", input: {}, webhooks: { address: "https://copy.test/api/hooks/1.x" }, expect: "https://copy.test/api/hooks/1.x" }];
  assert.deepEqual((await apps.scripts.save(owner, "hooks", { key: "open", kind: "action", summary: "Opens the address", code, tests }, options)).errors, []);
  await earlierTransactionsEnded(knex);
  await apps.apps.publish(owner, "hooks", {}, options);
  const appId = String((await apps.apps.find("hooks", options)).id);
  const address = await apps.scripts.runNamed("action", appId, "open", {}, { kind: "button" }, null, options);
  await knex("layer_links").insert({ workspace_id: workspaceId, kind: "calendars", record_id: "cal-1", next_sync_at: FUTURE });
  // The calendar's notices address, sealed as the layers' schedule seals it (the copy's session secret).
  const seal = createAppWebhooks({ resources: home.handles, systemContext: () => home.systemContext, gate: null, env: ENV }).seal(`layer ${workspaceId} cal-1`);
  const call = home.browser();
  return {
    workspaceId,
    appId,
    webhook: (query = "") => call("POST", `/api/hooks/${address.split("/api/hooks/")[1]}${query}`, { changed: "event-7" }),
    notice: (query = "") => call("POST", `/api/hooks/layers/${workspaceId}.cal-1.${seal}${query}`, null),
    calls: async () => Number((await knex("app_webhook_calls").where({ workspace_id: workspaceId }).count({ n: "*" }))[0].n),
    pushes: async () => (await apps.gate.read(home.ctx(owner), "pushes", { page: { size: 10, number: 1 } })).records.length,
    turn: async () => (await knex("layer_links").where({ workspace_id: workspaceId, record_id: "cal-1" }).first("next_sync_at")).next_sync_at.toISOString(),
    databaseNow: async () => (await knex.raw("select clock_timestamp() as at")).rows[0].at.toISOString()
  };
}

test("a home the copy's publish check refuses takes no webhook call, and Microsoft's check of its address is refused; another home's are taken", async (context) => {
  const cleanup = cleanupStack(context);
  const check = hostCheck();
  const refused = await homeWith(cleanup, "publish-check-hooks-a", check);
  const other = await homeWith(cleanup, "publish-check-hooks-b", check);
  check.refused.add(refused.workspaceId);

  assert.deepEqual(await refused.webhook(), WEBHOOK_REFUSED);
  assert.deepEqual(await refused.webhook("?validationToken=Validation%3A%201"), WEBHOOK_REFUSED);
  assert.deepEqual([await refused.calls(), await refused.pushes()], [0, 0], "nothing of the calls is kept");

  assert.deepEqual(await other.webhook(), { status: 202, body: { received: true }, location: null });
  assert.deepEqual([await other.calls(), await other.pushes()], [1, 1]);
  assert.deepEqual(check.asked, [
    { kind: "webhook", workspaceId: refused.workspaceId, subjectId: refused.appId, path: null, userId: null },
    { kind: "webhook", workspaceId: refused.workspaceId, subjectId: refused.appId, path: null, userId: null },
    { kind: "webhook", workspaceId: other.workspaceId, subjectId: other.appId, path: null, userId: null }
  ]);
});

test("a home the copy's publish check refuses takes no calendar notice, and its turn stays; another home's notice brings its turn forward", async (context) => {
  const cleanup = cleanupStack(context);
  const check = hostCheck();
  const refused = await homeWith(cleanup, "publish-check-notice-a", check);
  const other = await homeWith(cleanup, "publish-check-notice-b", check);
  check.refused.add(refused.workspaceId);

  assert.deepEqual(await refused.notice(), NOTICE_REFUSED);
  assert.deepEqual(await refused.notice("?validationToken=Validation%3A%201"), NOTICE_REFUSED);
  assert.equal(await refused.turn(), FUTURE, "its turn is where it was");

  // The turn is the database's now() as the notice is taken: between its clock read just before and just after.
  const before = await other.databaseNow();
  assert.deepEqual(await other.notice(), { status: 202, body: {}, location: null });
  const after = await other.databaseNow();
  const turn = await other.turn();
  assert.ok(before <= turn && turn <= after, `the other home's turn is now: ${before} <= ${turn} <= ${after}`);
  assert.deepEqual(check.asked, [
    { kind: "layer-notice", workspaceId: refused.workspaceId, subjectId: "cal-1", path: null, userId: null },
    { kind: "layer-notice", workspaceId: refused.workspaceId, subjectId: "cal-1", path: null, userId: null },
    { kind: "layer-notice", workspaceId: other.workspaceId, subjectId: "cal-1", path: null, userId: null }
  ]);
});
