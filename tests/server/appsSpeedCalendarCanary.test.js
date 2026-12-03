import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { createScriptChecks } from "../../packages/apps/src/server/scriptChecks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What Calendar's Google notices cost a run (D-213, D-214): its record calls counted as the script makes them, through
// the script checks' own records, as appsTemplateScriptCalls.test.js counts the other apps' scripts.
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

async function run(templateKey, scriptKey, { input, records, ...extra }) {
  const template = __testables.TEMPLATES.find((entry) => entry.key === templateKey);
  const script = template.scripts.find((entry) => entry.key === scriptKey);
  const calls = [];
  const counting = {
    run: (job) => pool.run({
      ...job,
      call: (group, operation, args) => {
        if (group === "records") calls.push(`${operation} ${args[0]}`);
        return job.call(group, operation, args);
      }
    })
  };
  const { runTests } = createScriptChecks({ pool: counting, ready: null });
  const [result] = await runTests({ ...script, tests: [{ name: "counted", input, records, ...extra }] }, templateTables(template));
  if (result.error) throw new Error(`${templateKey}.${scriptKey}: ${result.error}`);
  return { value: result.got ?? null, calls };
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
  const few = await run("calendar", "take_google_news", notices(1));
  const many = await run("calendar", "take_google_news", notices(59));
  assert.deepEqual([few.value, many.value], [{ synced: 1, changed: 1 }, { synced: 1, changed: 1 }]);
  const lookups = (result) => result.calls.filter((call) => call === "list cal_calendars").length;
  assert.deepEqual([lookups(few), lookups(many)], [1, 1]);
  assert.deepEqual(many.calls, few.calls);
});
