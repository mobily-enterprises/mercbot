import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The Calendar app's problems (D-217, amended): a sync Google refuses and a channel Google refuses each keep their own
// words in their own field, so a sync that goes through never clears why changes don't come in live, nor a channel
// opened why a calendar doesn't sync. Each script runs on the script checks' own records (the ones a template's tests
// run on), with Google's answer stood in, and what it wrote is read from its record calls.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

const calendarTemplate = __testables.TEMPLATES.find((entry) => entry.key === "calendar");
const SYNC_WORDS = "Syncing with Google failed: Not Found. Check the calendar's Google account and calendar id; it's tried again every 15 minutes.";
const CHANNEL_WORDS = "Google won't send changes, so they come in every 15 minutes, and it's asked again within the hour: Not Found.";

/** One run of a Calendar script on `calendar`, Google answering `google`: the values of each update to the calendar. */
async function calendarWrites(scriptKey, calendar, google, input = {}) {
  const script = calendarTemplate.scripts.find((entry) => entry.key === scriptKey);
  const writes = [];
  const watching = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records" && operation === "update" && args[0] === "cal_calendars") writes.push(args[2]);
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: watching, ready: null });
  const records = {
    cal_calendars: [{ name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group", sync_token: "t1", page_token: "", events_in: 0, channel_id: "ch-1", channel_token: "secret-1", channel_resource: "res-9", ...calendar }],
    events: [],
    cal_event_links: []
  };
  const webhooks = { address: "https://copy.test/api/hooks/1.x", token: "tok-1" };
  const [result] = await runTests({ ...script, tests: [{ name: "watched", input, records, connected: { "google-calendar.calendar_info": google }, webhooks }] }, templateTables(calendarTemplate));
  if (result.error) throw new Error(`calendar.${scriptKey}: ${result.error}`);
  return writes;
}

const refused = { error: "Not Found" };
const synced = { events: [], nextPageToken: "", syncToken: "t2" };
const opened = { resourceId: "res-10", ends: "2030-03-17T00:00:00.000Z" };
const touches = (writes, field) => writes.some((values) => Object.hasOwn(values, field));

test("a sync Google refuses keeps why and what to do as the calendar's problem, and leaves the channel's problem as it was", async () => {
  const writes = await calendarWrites("sync_calendars", { channel_problem: CHANNEL_WORDS }, refused);
  assert.equal(writes.at(-1).problem, SYNC_WORDS);
  assert.equal(touches(writes, "channel_problem"), false);
});

test("a sync that goes through clears the calendar's problem, and leaves the channel's problem as it was", async () => {
  const writes = await calendarWrites("sync_calendars", { problem: SYNC_WORDS, channel_problem: CHANNEL_WORDS }, synced);
  assert.equal(writes.at(-1).problem, "");
  assert.equal(touches(writes, "channel_problem"), false);
});

test("a channel Google refuses keeps why, and that changes come every 15 minutes, as its own problem, leaving the sync's as it was", async () => {
  const writes = await calendarWrites("renew_channels", { channel_id: "", channel_resource: "", problem: SYNC_WORDS }, refused);
  assert.equal(writes.at(-1).channel_problem, CHANNEL_WORDS);
  assert.equal(touches(writes, "problem"), false);
});

test("a channel Google opens clears the channel's problem, and leaves the sync's problem as it was", async () => {
  const writes = await calendarWrites("renew_channels", { channel_id: "", channel_resource: "", problem: SYNC_WORDS, channel_problem: CHANNEL_WORDS }, opened);
  assert.equal(writes.at(-1).channel_problem, "");
  assert.equal(touches(writes, "problem"), false);
});

test("linking a calendar Google refuses keeps the channel's words and the sync's, each in its own field", async () => {
  const writes = await calendarWrites("link_calendar", { source: "This app", sync_token: "", channel_id: "", channel_token: "", channel_resource: "" }, refused, { id: "1" });
  assert.deepEqual(
    writes.filter((values) => Object.hasOwn(values, "problem") || Object.hasOwn(values, "channel_problem")),
    [
      { channel_id: "", channel_token: "", channel_resource: "", channel_ends: null, channel_problem: CHANNEL_WORDS },
      { problem: SYNC_WORDS }
    ]
  );
});

test("the three scripts that sync a calendar carry the same sync", () => {
  const syncOf = (key) => {
    const code = calendarTemplate.scripts.find((entry) => entry.key === key).code;
    const start = code.indexOf("async function syncOne(");
    return code.slice(start, code.indexOf("\n}\n", start) + 2);
  };
  const [first, ...others] = ["link_calendar", "take_google_news", "sync_calendars"].map(syncOf);
  assert.ok(first.length > 100);
  assert.deepEqual(others, [first, first]);
});
