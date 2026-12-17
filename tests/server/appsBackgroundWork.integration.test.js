import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { membersOn, NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppsRuntime } from "../../packages/apps/src/server/appsRuntime.js";

// The apps' background loop's due work besides watches (appsRuntime.js runDue, AppsFeature's `also`): the scripts' due
// jobs and the layers' schedule (D-254) are each a part of their own, as the loop's parts are (watches.js start), so a
// script job whose claim keeps failing never keeps any home's linked calendars and address books from their turn.

test("a script job that keeps failing never keeps the layers' schedule from its turn", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-background-work" });
  const { knex, userId, workspaceId, options } = home;
  const records = {
    directory: { listHomeBots: async () => [], homeBotFaces: async () => [], findBot: async () => null, liveMainBot: async () => null },
    chats: membersOn(knex),
    rules: { chatBotRule: () => true, personalRule: () => true }
  };
  const runtime = createAppsRuntime({
    resources: home.handles,
    systemContext: () => home.systemContext,
    records,
    anyapi: home.apps.anyapi,
    notices: home.notices,
    env: testServerEnv({ APP_ENV: "test" }),
    homes: home.workspaces,
    publishCheck: null,
    proposals: null,
    connected: () => NO_CONNECTED_APPS
  });
  cleanup.after(() => runtime.scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await runtime.apps.createApp(owner, { name: "Chores" }, options);
  const job = { key: "nightly", kind: "job", summary: "Tidies up each night.", settings: { every: "day" }, code: "async function main() { return 1; }", tests: [{ name: "runs", input: {}, expect: 1 }] };
  assert.deepEqual((await runtime.scripts.save(owner, "chores", job, options)).errors, []);
  await earlierTransactionsEnded(knex);
  await runtime.apps.publish(owner, "chores", {}, options);
  // Its timetable broken as no save lets it be (a time zone no clock knows), and due: each claim of it fails.
  await knex("app_scripts").where({ workspace_id: workspaceId, key: "nightly", draft: false }).update({
    settings: JSON.stringify({ every: "day", at: "00:00", timeZone: "Nowhere/Never" }),
    next_run_at: knex.raw("now() - interval '1 minute'")
  });
  // A linked calendar whose turn has come, in a home without the calendars' tables: its turn takes it off the schedule.
  await knex("layer_links").insert({ workspace_id: workspaceId, kind: "calendars", record_id: "1", linked_by_user_id: userId, next_sync_at: knex.raw("now() - interval '1 minute'") });
  const warned = context.mock.method(console, "warn", () => {});

  assert.equal(await runtime.runDue({ matchChanges: runtime.watches.matchChanges }), false);
  assert.equal(await knex("layer_links").where({ workspace_id: workspaceId }).first(), undefined, "the layers' schedule had its turn");
  assert.deepEqual(warned.mock.calls.map((call) => [call.arguments[0], call.arguments[1]?.name]), [
    ["The apps' background loop couldn't run the scripts' due jobs; it tries again on its next turn.", "RangeError"]
  ]);
});
