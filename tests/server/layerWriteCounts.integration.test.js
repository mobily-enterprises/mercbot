import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { withLayerWrites } from "../../packages/apps/src/server/layerWrites.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// Write-through (D-253) of many linked events changed at once (a bulk change, an import, a bot's sheet): each goes to
// Google, which takes changes one at a time, and the home's side reads the events, their links and calendars once for
// them all and writes what Google took together: the statements for 40 events are those for 3. A stand-in for Google
// answers as appConnected.js's `run` does.

/** A home with the calendar layer and a stand-in Google that notes each event it's sent (`asked`), as `slug`. */
async function layerHome(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const { knex, userId } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const member = home.ctx({ type: "person", id: userId, name: "Pat" });
  await createTableCatalog({ registry, gate }).ensureTable(member, "calendar_events");
  const asLayer = { ...member, layer: true };
  const rec = layerRecords(gate, asLayer, await registry.loadTables(home.options));
  const asked = [];
  const google = { usable: () => true, choices: async () => [], actions: async () => [], async run(_call, request) {
    asked.push(request.input.eventId);
    return { status: "done", result: { etag: `v2-${request.input.eventId}` } };
  } };
  // The home's time zone, as the server keeps it for every layer.
  const homeZone = createHomeZone({ resources });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => google, systemContext, homeZone, webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  const through = withLayerWrites(gate, { registry, connected: () => google, systemContext, schedule: () => schedule, homeZone });
  return { knex, userId, member, rec, asked, through };
}

test("changing 40 linked events at once costs the home the statements 3 do, each sent to Google once", async (context) => {
  const { knex, userId, member, rec, asked, through } = await layerHome(context, "layer-write-counts");

  /** A calendar linked to Google with `size` events, each then renamed in one call; answers its statements. */
  const statementsFor = async (size) => {
    const calendar = await rec("create", "calendars", { name: `Family ${size}`, provider: "Google", account: "pat@example.com", external_id: `fam-${size}@group`, linked_by: userId });
    const events = await rec("createMany", "events", Array.from({ length: size }, (_, index) => ({ title: `Swim ${index}`, starts: "2030-03-04T15:00:00.000Z", status: "Confirmed" })));
    await rec("createMany", "calendar_events", events.map((event, index) => ({ event: event.id, calendar: calendar.id, external_id: `g-${size}-${index}`, version: "v1" })));
    asked.length = 0;
    const statements = await queriesDuring(knex, () => through.updateMany(member, "events", events.map((event, index) => ({ id: event.id, values: { title: `Lesson ${index}` } }))));
    assert.equal(asked.length, size, "each event sent to Google once");
    const now = await rec("list", "events", { where: "=id in params.ids", params: { ids: events.map((event) => String(event.id)) } });
    assert.deepEqual(now.map((event) => event.title).sort(), events.map((_event, index) => `Lesson ${index}`).sort());
    const links = await rec("list", "calendar_events", { where: "=calendar == params.calendar", params: { calendar: calendar.id } });
    assert.deepEqual(links.map((link) => link.version).sort(), links.map((link) => `v2-${link.external_id}`).sort(), "each link keeps the version Google gave");
    return statements;
  };
  await statementsFor(2); // the first change warms what every one reads once (the home's AnyAPI tables)
  const few = await statementsFor(3);
  const many = await statementsFor(40);
  context.diagnostic(`statements: 3 events ${few}, 40 events ${many}`);
  assert.equal(many, few, `3 events: ${few} statements; 40: ${many}`);
});

// The gate's checks of the values come first, as a new event's do: a moment that isn't one is its 400, never sent.
test("a linked event's change with a moment that isn't one is the gate's 400, and nothing goes to Google", async (context) => {
  const { userId, member, rec, asked, through } = await layerHome(context, "layer-write-checked");
  const calendar = await rec("create", "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "fam@group", linked_by: userId });
  const event = await rec("create", "events", { title: "Swim", starts: "2030-03-04T15:00:00.000Z", status: "Confirmed" });
  await rec("create", "calendar_events", { event: event.id, calendar: calendar.id, external_id: "g-1", version: "v1" });
  const invalid = { statusCode: 400, code: "apps_value_datetime_invalid" };
  await assert.rejects(through.update(member, "events", event.id, { starts: "tomorrow" }), invalid);
  await assert.rejects(through.updateMany(member, "events", [{ id: event.id, values: { starts: "tomorrow" } }]), invalid);
  assert.deepEqual(asked, []);
});
