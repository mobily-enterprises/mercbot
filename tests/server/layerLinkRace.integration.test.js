import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { createContactsSync } from "../../packages/apps/src/server/contactsSync.js";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// D-15: two people link the same calendar or address book at the same moment (two members' parts, or a bot's link and a
// part's, maybe on two servers). The link is claimed by its provider, account and id before the home's rows are looked
// at, so one link makes the home's calendar (or book) and reads its events in once; the other is told, in words, that
// someone else is linking it right now. A stand-in for Google answers as appConnected.js's `run` does.

const NOW = () => new Date("2030-03-01T09:00:00Z");
const EVENTS = Object.freeze([1, 2, 3].map((n) => ({ id: `g-${n}`, etag: "1", title: `Swim ${n}`, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", cancelled: false, location: "", description: "" })));
const CONTACTS = Object.freeze([1, 2, 3].map((n) => ({ id: `people/c${n}`, etag: "1", removed: false, name: `Ana ${n}`, emails: [`ana${n}@example.com`], phones: [] })));

async function homeWithLayers(context, cleanup, slug) {
  const home = await appsHome(cleanup, { slug });
  const { knex } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  // The linker is in the home, as `linked_by` must be.
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  const catalog = createTableCatalog({ registry, gate });
  const member = home.ctx({ type: "person", id: home.userId, name: "Pat" });
  await catalog.ensureTable(member, "calendar_events");
  await catalog.ensureTable(member, "contact_sources");
  const tables = await registry.loadTables(home.options);
  const ctx = { options: home.options, actor: { type: "system", id: null, name: "Layers" }, via: { kind: "layer" } };
  // The home's time zone, as the server keeps it for every layer.
  const homeZone = createHomeZone({ resources });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => assert.fail("the schedule asks no provider here"), systemContext, homeZone, webhooks: { seal: () => "seal", base: () => "https://copy.test" } });
  return { home, knex, rec: layerRecords(gate, ctx, tables), schedule, zone: () => homeZone.zoneOf(home.options) };
}

/** Both links' outcomes: what each answered or the words it was refused in. */
const settled = async (links) => (await Promise.allSettled(links)).map((outcome) => (outcome.status === "fulfilled" ? "linked" : outcome.reason.message)).sort();

test("two people linking the same calendar at once make one calendar, its events read in once, and the other is told why", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, knex, rec, schedule, zone } = await homeWithLayers(context, cleanup, "layer-link-race-cal");
  const ask = async (_calendar, _action, input) => (input.action === "watch" ? { channelId: "ch", ends: "2099-01-01T00:00:00.000Z" } : { expired: false, events: EVENTS, nextPageToken: "", syncToken: "t1" });
  const layer = () => createCalendarSync({ rec, ask, notices: { address: async () => "https://copy.test/x", token: () => "sealed" }, schedule: schedule.forHome(home.workspaceId, "calendars"), now: NOW, zone });
  const chosen = { provider: "Google", account: "pat@example.com", externalId: "family@group", name: "Family", linkedBy: home.userId };
  assert.deepEqual(await settled([layer().link(chosen), layer().link(chosen)]), ["This calendar is being linked by someone else right now: try again in a moment.", "linked"]);
  const calendars = await rec("list", "calendars", { where: "=external_id == params.id", params: { id: "family@group" } });
  const events = await rec("list", "events", { where: "=title.startsWith(params.swim)", params: { swim: "Swim" } });
  assert.deepEqual([calendars.length, events.map((event) => event.title).sort()], [1, ["Swim 1", "Swim 2", "Swim 3"]]);
  // Linked, it is linked again freely: the claim lasted only while the first looked and made, and left nothing behind.
  assert.equal((await layer().link(chosen)).calendar.id, calendars[0].id);
  const scheduled = await knex("layer_links").where({ workspace_id: home.workspaceId }).select("record_id");
  assert.deepEqual(scheduled.map((row) => row.record_id), [String(calendars[0].id)]);
});

test("two people linking the same address book at once make one book, its contacts read in once, and the other is told why", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, rec, schedule } = await homeWithLayers(context, cleanup, "layer-link-race-book");
  const ask = async () => ({ contacts: CONTACTS, nextPageToken: "", syncToken: "s1" });
  const layer = () => createContactsSync({ rec, ask, schedule: schedule.forHome(home.workspaceId, "address_books"), now: NOW });
  const chosen = { provider: "Google", account: "Google Contacts: pat@example.com", externalId: "contactGroups/myContacts", name: "My Contacts", linkedBy: home.userId };
  assert.deepEqual(await settled([layer().link(chosen), layer().link(chosen)]), ["This address book is being linked by someone else right now: try again in a moment.", "linked"]);
  const books = await rec("list", "address_books", { where: "=external_id == params.id", params: { id: "contactGroups/myContacts" } });
  const contacts = await rec("list", "contacts", { where: "=name.startsWith(params.ana)", params: { ana: "Ana" } });
  assert.deepEqual([books.length, contacts.map((contact) => contact.name).sort()], [1, ["Ana 1", "Ana 2", "Ana 3"]]);
});
