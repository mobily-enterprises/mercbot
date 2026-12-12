import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase, earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";

// The Calendar app's sync (D-219, now the calendar layer's, D-246): two syncs of one calendar at the same moment, as on
// two servers (Google's notice taken by one, the 15-minute catch-up by the other), each its own run and transaction,
// never make the same events twice. An app's two jobs on the calendar layer (as the Calendar app had them: one taking
// Google's notices, one catching up every 15 minutes) run on the real runners; a stand-in for Google answers
// the page only once both runs have asked, so they surely overlap. The second run finds the calendar's lease held by
// the first (layerSchedule.js `lease`, D-15) and reads nothing.

/** The app's two jobs, each a sync of the calendar on the layer: Google's notices taken, and the 15-minute catch-up. */
const JOBS = Object.freeze({
  take_notices: {
    key: "take_notices",
    kind: "job",
    summary: "Brings a linked calendar up to date when Google says it changed.",
    settings: { watch: { table: "calendar_notices", on: "create" } },
    code: "async function main(input) { return calendars.takeNotices(input.changes.map((change) => change.record)); }",
    tests: [{ name: "takes a batch of notices", input: { changes: [{ record: { body: "", headers: "{}" } }] }, calendars: { takeNotices: { synced: ["1"], refused: 0 } }, expect: { synced: ["1"], refused: 0 } }]
  },
  catch_up: {
    key: "catch_up",
    kind: "job",
    summary: "Keeps every linked calendar current.",
    settings: { every: "15min" },
    code: "async function main() { return calendars.catchUp(); }",
    tests: [{ name: "catches up", input: {}, calendars: { catchUp: { synced: ["1"] } }, expect: { synced: ["1"] } }]
  }
});
const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const SECRET = "calendar sync test secret";
const RUNS = 2;
const EVENTS = ["g-1", "g-2", "g-3"].map((id, index) => ({
  id, etag: "1", title: `Swim ${index + 1}`, start: `2030-03-0${index + 4}T15:00:00Z`, end: `2030-03-0${index + 4}T16:00:00Z`, cancelled: false, description: ""
}));

/**
 * Google's stand-in: a read of what changed waits until `runs` reads have come, or another run is seen waiting on a
 * lock (as a second sync of the calendar waits on its row) or ended without reading (it found the calendar's lease
 * held), then every read gets the same page. Without the lease (or the row's lock) both runs read Google and get the
 * page together; with it, the second reads nothing, and the first answers.
 */
function heldGoogle(runs, knex) {
  let release = null;
  let refuse = null;
  const allIn = new Promise((resolve, reject) => {
    release = resolve;
    refuse = reject;
  });
  let asked = 0;
  let released = false;
  allIn.then(() => { released = true; }, () => { released = true; });
  // Looks at the database until the other run waits on a lock or has ended; after 10 seconds, which only a hang takes,
  // the held read fails in words, so its run is kept failed with them.
  const watchForWaiting = async () => {
    const end = Date.now() + 10_000;
    while (!released) {
      const [{ waiting }] = await knex.raw("select count(*)::int as waiting from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'").then((result) => result.rows);
      // Or the other run ended without reading: it found the calendar's lease held (layerSchedule.js `lease`, D-15).
      const [{ ended }] = await knex.raw("select count(*)::int as ended from app_script_runs").then((result) => result.rows);
      if (waiting > 0 || ended >= runs - 1) release();
      else if (Date.now() > end) refuse(new Error(`Google's stand-in: the other sync never read, waited on a lock or ended (${waiting} waiting, ${ended} ended).`));
      else await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  return {
    usable: (id) => id === "google-calendar",
    choices: async () => [{ id: "google-calendar", name: "Google Calendar" }],
    actions: async () => [],
    async run(_call, request) {
      if (request.action !== "calendar_info" || request.input.action !== "changes") throw new Error(`unexpected ${request.action}`);
      asked += 1;
      if (asked >= runs) release();
      else void watchForWaiting();
      await allIn;
      return { expired: false, events: EVENTS, nextPageToken: "", syncToken: "t2" };
    }
  };
}

test("syncs of one calendar at the same moment make each Google event once", async (context) => {
  const cleanup = cleanupStack(context);
  let google = null;
  const home = await appsHome(cleanup, { slug: "apps-calendar-sync", extras: { inputs: { "mercbot.app-connected": { usable: () => true, choices: async () => [], actions: async () => [], run: (...args) => google.run(...args) } } } });
  // Its own connection to look at locks with, apart from the pool the runs hold.
  const watcher = await connectTestDatabase();
  cleanup.after(() => watcher.destroy());
  google = heldGoogle(RUNS, watcher);
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  // Two servers' script runners.
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: SECRET });
  const runner = () => createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, homeBots: async () => [], connected: () => google });
  scripts = runner();
  const other = runner();
  cleanup.after(() => { scripts.close(); other.close(); });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "events", fields: [{ key: "title", type: "text" }, { key: "starts", type: "datetime" }, { key: "ends", type: "datetime" }, { key: "status", type: "choice", choices: ["Planned", "Confirmed", "Cancelled", "Done"] }, { key: "notes", type: "longtext" }] }, options);
  for (const key of ["calendars", "calendar_events", "calendar_notices"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  await apps.createApp(owner, { name: "Calendar" }, options);
  for (const key of ["take_notices", "catch_up"]) assert.deepEqual((await scripts.save(owner, "calendar", JOBS[key], options)).errors, [], key);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "calendar", {}, options);
  const app = await apps.find("calendar", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-calendar"]) });
  const ctx = home.ctx(owner);
  // A linked calendar whose live notices last well past the run, so the catch-up only syncs it; made as the layer, whose
  // alone what links a calendar is (D-252).
  const family = await gate.create({ ...ctx, layer: true }, "calendars", {
    name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", cursor: "t1", channel_id: "ch-1", channel_ends: "2099-01-01T00:00:00.000Z"
  });
  // Google's notice, as the webhook records it, with the token the server sealed for that calendar, for the notice job;
  // and the 15-minute catch-up due now.
  const token = createAppWebhooks({ resources, systemContext, gate, env }).seal(`calendar ${family.id}`);
  await gate.create(ctx, "calendar_notices", { body: "", headers: JSON.stringify({ "x-goog-channel-id": "ch-1", "x-goog-channel-token": token, "x-goog-resource-state": "exists" }) });
  await knex("app_scripts").where({ app_id: app.id, key: "catch_up", draft: false }).update({ next_run_at: knex.raw("now() - interval '1 minute'") });
  await earlierTransactionsEnded(knex);

  // Each server takes one job (SKIP LOCKED): one the timetable's, the other the watch's; both sync the same calendar.
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  await Promise.all([scripts.runDue({ matchChanges: watches.matchChanges, max: 1 }), other.runDue({ matchChanges: watches.matchChanges, max: 1 })]);
  const ran = await knex("app_script_runs").whereIn("script_id", knex("app_scripts").select("id").where({ app_id: app.id })).select("ok", "error");
  assert.deepEqual(ran.map((run) => [run.ok, run.error ?? null]), [[true, null], [true, null]], "both jobs ran, and neither failed");
  const read = async (table) => (await gate.read(home.ctx(owner), table, { page: { size: 50, number: 1 } })).records;
  assert.equal((await read("events")).length, EVENTS.length, "each Google event made once");
  assert.equal((await read("calendar_events")).length, EVENTS.length, "and linked once");
});
