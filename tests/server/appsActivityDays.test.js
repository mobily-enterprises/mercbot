import assert from "node:assert/strict";
import test from "node:test";
import { createAuditReads } from "../../packages/apps/src/server/auditReads.js";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";

// The Activity tab's From and To (D-35, D-140): days the person picks are the home's days, in its time zone, whatever
// the server's own clock says. The read runs in its home's zone, as the runtime runs it (appsRuntime.js zoned), the
// zone read from the home's settings (a stand-in of the one row).
function readsIn(zone) {
  const asked = [];
  const auditEvents = { query: async (query) => (asked.push(query.filters), { records: [] }) };
  const reads = createAuditReads({
    auditEvents,
    repository: { latestActors: async () => [] },
    people: { names: async () => new Map(), activeIds: async () => [] },
    registry: { loadTables: async () => [] }
  });
  const homeZone = createHomeZone({ resources: { appSettings: { query: async () => ({ records: [{ timeZone: zone }] }) }, auditEvents } });
  const options = { context: { workspace: { id: "3" } } };
  const activity = (filters) => homeZone.inHomeZone(options, () => reads.activity({ options }, filters));
  return { activity, asked };
}

test("the Activity tab's From and To are whole days in the home's time zone", async () => {
  const { activity, asked } = readsIn("Australia/Perth");
  await activity({ from: "2026-12-01", to: "2026-12-02" });
  assert.equal(new Date(asked[0].atFrom).toISOString(), "2026-11-30T16:00:00.000Z");
  assert.equal(new Date(asked[0].atBefore).toISOString(), "2026-12-02T16:00:00.000Z");
});

test("a To day the clocks change on ends at the home's next midnight", async () => {
  const { activity, asked } = readsIn("Europe/Rome");
  await activity({ from: "2026-03-29", to: "2026-03-29" });
  assert.equal(new Date(asked[0].atFrom).toISOString(), "2026-03-28T23:00:00.000Z");
  assert.equal(new Date(asked[0].atBefore).toISOString(), "2026-03-29T22:00:00.000Z");
});

test("a From or To that isn't a day is refused, saying the form a day takes", async () => {
  const { activity } = readsIn("UTC");
  await assert.rejects(activity({ to: "yesterday" }), {
    statusCode: 400,
    code: "apps_activity_day_invalid",
    message: "\"yesterday\" isn't a day such as 2026-12-01.",
    params: { day: "yesterday" }
  });
});
