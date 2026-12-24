import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { dueCalendar, dueReminder, layersRuntime, unattendedConnected } from "../support/unattendedWork.mjs";

// A copy built on Mercbot may refuse the work a home's apps start by themselves (`mercbot.work-check`, D-338), as a
// host does for a person or a home it stopped: the jobs' loop asks it before each due job runs. Here the apps feature
// runs as the server starts it, given a check that refuses one home; the other home's job runs as before. A date field's
// reminder and a linked calendar's turn ask it too. Without a check (every other apps test) nothing is asked and all of
// it runs.

const ENV = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "work check test secret" });

/** A host's check that refuses the homes in `refused`, keeping what it was asked. */
function hostCheck() {
  const check = {
    asked: [],
    refused: new Set(),
    async mayWork(item) {
      check.asked.push(item);
      return check.refused.has(item.workspaceId) ? { ok: false, message: "This home is paused." } : { ok: true };
    }
  };
  return check;
}

/** A home on `check` whose app has a daily job adding a ping, its slot come. */
async function homeWith(cleanup, slug, check) {
  const home = await appsHome(cleanup, { slug, extras: { inputs: { "mercbot.work-check": check } } });
  const { knex, apps, options, userId, workspaceId } = home;
  const owner = { type: "person", id: userId, name: "Pat" };
  await apps.registry.createTable(owner, { key: "pings", fields: [{ key: "note", type: "text" }] }, options);
  await apps.apps.createApp(owner, { name: "Pinger" }, options);
  const code = 'async function main() { await records.create("pings", { note: "ping" }); return 1 }';
  const job = { key: "ping", kind: "job", summary: "Pings daily", settings: { every: "day", at: "02:00" }, code, tests: [{ name: "pings", input: {}, records: { pings: [] }, expect: 1 }] };
  assert.deepEqual((await apps.scripts.save(owner, "pinger", job, options)).errors, []);
  await earlierTransactionsEnded(knex);
  await apps.apps.publish(owner, "pinger", {}, options);
  const live = () => knex("app_scripts").where({ workspace_id: workspaceId, key: "ping", draft: false }).first("id", "next_run_at");
  const { id: scriptId } = await live();
  await knex("app_scripts").where({ id: scriptId }).update({ next_run_at: new Date(Date.now() - 1000) });
  return {
    workspaceId: String(workspaceId),
    userId: String(userId),
    scriptId: String(scriptId),
    runDue: () => apps.scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }) }),
    pings: async () => (await apps.gate.read(home.ctx(owner), "pings", { page: { size: 10, number: 1 } })).records.length,
    runs: () => knex("app_script_runs").where({ script_id: scriptId }).orderBy("id").select("ok", "error", "calls", "via"),
    slotAhead: async () => (await live()).next_run_at.getTime() > Date.now()
  };
}

test("a due job the copy's work check refuses does nothing, its slot passes and its run says why; another home's runs", async (context) => {
  const cleanup = cleanupStack(context);
  const check = hostCheck();
  const paused = await homeWith(cleanup, "work-check-paused", check);
  const other = await homeWith(cleanup, "work-check-other", check);
  check.refused.add(paused.workspaceId);

  await paused.runDue();

  assert.equal(await paused.pings(), 0, "the refused job added nothing");
  assert.deepEqual(await paused.runs(), [{ ok: false, error: "Didn't run: This home is paused.", calls: 0, via: { kind: "timetable", refused: true } }]);
  assert.equal(await paused.slotAhead(), true, "its slot passed, so it isn't run again until the next");
  assert.equal(await other.pings(), 1, "the other home's job ran");
  assert.deepEqual((await other.runs()).map((run) => [run.ok, run.error]), [[true, null]]);
  assert.deepEqual(
    check.asked.sort((a, b) => a.workspaceId.localeCompare(b.workspaceId, "en", { numeric: true })),
    [paused, other]
      .map((home) => ({ kind: "job", workspaceId: home.workspaceId, subjectId: home.scriptId, userId: home.userId }))
      .sort((a, b) => a.workspaceId.localeCompare(b.workspaceId, "en", { numeric: true })),
    "asked once for each home's job, as its person"
  );
});

/** A home on `check` and the connected apps stand-in `standIn` (unattendedConnected's). */
const homeOn = (cleanup, slug, check, standIn) =>
  appsHome(cleanup, { slug, env: ENV, extras: { inputs: { "mercbot.work-check": check, "mercbot.app-connected": standIn.connected } } });

test("a due reminder the copy's work check refuses is not sent, nor later; another home's is", async (context) => {
  const cleanup = cleanupStack(context);
  const check = hostCheck();
  const standIn = unattendedConnected();
  const pausedHome = await homeOn(cleanup, "work-check-remind-paused", check, standIn);
  const otherHome = await homeOn(cleanup, "work-check-remind-other", check, standIn);
  const paused = await dueReminder(pausedHome, standIn, { title: "Paused" });
  const other = await dueReminder(otherHome, standIn, { title: "Other" });
  check.refused.add(String(pausedHome.workspaceId));

  await pausedHome.apps.reminders.runDue();
  check.refused.clear();
  await pausedHome.apps.reminders.runDue();

  assert.deepEqual(standIn.notices.map((notice) => [notice.userIds, notice.text.split(",")[0]]), [[[String(otherHome.userId)], "From Appointments: Other"]]);
  assert.deepEqual([await paused.sent(), await other.sent()], [true, true], "the refused one passed as sent, so it never goes later");
  assert.deepEqual(
    check.asked.map((item) => item.subjectId).sort(),
    [paused.reminderId, other.reminderId].sort(),
    "asked once for each reminder"
  );
  assert.deepEqual(check.asked.find((item) => item.subjectId === paused.reminderId), {
    kind: "reminder", workspaceId: String(pausedHome.workspaceId), subjectId: paused.reminderId, userId: null
  });
});

test("a linked calendar's turn the copy's work check refuses reads nothing and waits for its next; another home's is read", async (context) => {
  const cleanup = cleanupStack(context);
  const check = hostCheck();
  const standIn = unattendedConnected();
  const pausedHome = await appsHome(cleanup, { slug: "work-check-layer-paused" });
  const otherHome = await appsHome(cleanup, { slug: "work-check-layer-other" });
  const runtime = layersRuntime(pausedHome, cleanup, { workCheck: check, standIn });
  const paused = await dueCalendar(pausedHome, runtime, { externalId: "paused@group" });
  const other = await dueCalendar(otherHome, runtime, { externalId: "other@group" });
  check.refused.add(String(pausedHome.workspaceId));

  await runtime.layerSchedule.runDue();

  assert.deepEqual(standIn.read, ["other@group"], "only the other home's calendar was read");
  assert.equal(await paused.turnAhead(), true, "the refused turn passed: its next is ahead");
  assert.deepEqual(check.asked.find((item) => item.subjectId === paused.recordId), {
    kind: "layer-sync", workspaceId: String(pausedHome.workspaceId), subjectId: paused.recordId, userId: String(pausedHome.userId)
  }, "asked as the person who linked it");
  assert.equal(await other.turnAhead(), true);
});
