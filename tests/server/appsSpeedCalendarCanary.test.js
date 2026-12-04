import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// What Calendar's Google notices cost a run (D-213, D-214): its record calls counted as the script makes them, through
// the script checks' own records, as appsTemplateScriptCalls.test.js counts the other apps' scripts.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** A run of Calendar's take_google_news as one of its tests: what it returned, and each record call, "<operation> <table>". */
async function run(scriptTest) {
  const { value, calls } = await runTemplateScript(pool, "calendar", "take_google_news", scriptTest);
  return { value, calls: calls.map(({ operation, args }) => `${operation} ${args[0]}`) };
}

const range = (count, make) => Array.from({ length: count }, (_, index) => make(index));
const notice = (channel, token) => ({ record: { headers: JSON.stringify({ "x-goog-channel-id": channel, "x-goog-channel-token": token, "x-goog-resource-state": "exists" }) } });

/** Notices from `stale` channels no calendar has (one unlinked, or replaced), then one from the linked calendar's own. */
function notices(stale) {
  return {
    input: { changes: [...range(stale, (index) => notice(`ch-old-${index}`, "old")), notice("ch-1", "secret-1")] },
    records: {
      cal_calendars: [{ name: "Family", source: "Google", account: "pat@example.com", external_id: "family@group", sync_token: "t1", page_token: "", events_in: 0, channel_id: "ch-1", channel_token: "secret-1", channel_resource: "res-9" }],
      events: [],
      cal_event_links: []
    },
    connected: { "google-calendar.calendar_info": { events: [{ id: "g-1", etag: "1", title: "Fair", start: "2030-03-01", end: "2030-03-02", cancelled: false, description: "" }], nextPageToken: "", syncToken: "t2" } }
  };
}

test("Calendar's take_google_news finds the notices' calendars in one read, for notices from 2 channels as from 60", async () => {
  const few = await run(notices(1));
  const many = await run(notices(59));
  assert.deepEqual([few.value, many.value], [{ synced: 1, changed: 1 }, { synced: 1, changed: 1 }]);
  const lookups = (result) => result.calls.filter((call) => call === "list cal_calendars").length;
  assert.deepEqual([lookups(few), lookups(many)], [1, 1]);
  assert.deepEqual(many.calls, few.calls);
});
