import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";

// A page a layer's sync reads is applied whole or not at all (D-246, D-249): its new events (or contacts) and the links
// that name them by their id there are written in one transaction. A page whose links' write fails after its events were
// made leaves nothing, so its next turn reads it again and makes each event once, never a second copy no link names. A
// stand-in for Google answers as appConnected.js's `run` does; the platform's schedule (layerSchedule.js) runs the turns.

const EVENTS = Object.freeze([1, 2, 3].map((n) => ({ id: `g-${n}`, etag: "1", title: `Swim ${n}`, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", cancelled: false, location: "", description: "" })));
const CONTACTS = Object.freeze([1, 2, 3].map((n) => ({ id: `people/c${n}`, etag: "1", removed: false, name: `Ana ${n}`, emails: [`ana${n}@example.com`], phones: [] })));

/**
 * A home with the shared calendar and contact tables, and the platform's schedule over a data gate whose first many-record
 * write to `refused` fails, as a lost connection would, after the page's other writes.
 */
async function homeWithLayers(context, cleanup, slug, refused, provider) {
  const home = await appsHome(cleanup, { slug, extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId } = home;
  cleanup.after(() => knex("layer_links").where({ workspace_id: home.workspaceId }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context });
  const member = home.ctx({ type: "person", id: userId, name: "Pat" });
  const catalog = createTableCatalog({ registry, gate });
  await catalog.ensureTable(member, "calendar_events");
  await catalog.ensureTable(member, "contact_sources");
  // Named by its key (the layer's records) or its id (a script's).
  const named = [refused, String((await registry.loadTables(home.options)).find((table) => table.key === refused).id)];
  let failed = false;
  const failing = {
    ...gate,
    async createMany(ctx, key, list) {
      if (named.includes(String(key)) && !failed) {
        failed = true;
        throw new Error("Connection terminated unexpectedly");
      }
      return gate.createMany(ctx, key, list);
    }
  };
  const schedule = createLayerSchedule({
    resources, gate: failing, registry, connected: () => provider, systemContext, homeZone: createHomeZone({ resources }),
    webhooks: { seal: () => "seal", base: () => "https://copy.test" }
  });
  const rec = layerRecords(gate, { ...member, layer: true }, await registry.loadTables(home.options));
  /** One turn of the schedule for the home's linked `kind`, brought to now; a failed one is said in the log only. */
  const turn = async (kind) => {
    await schedule.nudge(home.workspaceId, kind);
    await schedule.runDue();
  };
  /** The scripts' runner over the same gate, as a screen's layer part asks it (layerParts.js), outside any run. */
  const scriptsOf = () => {
    const scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate: failing, apps, env: testServerEnv({ APP_ENV: "test" }), homeBots: async () => [], connected: () => provider, layerSchedule: schedule });
    cleanup.after(() => scripts.close());
    return scripts;
  };
  return { home, rec, schedule, turn, refusedYet: () => failed, apps, member, scriptsOf };
}

/** The values of `field` among `rows`, sorted. */
const sorted = (rows, field) => rows.map((row) => row[field]).sort();

test("a calendar page whose links' write fails makes no events, and its next turn makes each event once", async (context) => {
  const cleanup = cleanupStack(context);
  const google = {
    usable: () => true, choices: async () => [], actions: async () => [],
    async run(_call, request) {
      const { input } = request;
      if (input.action === "watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      return { expired: false, events: EVENTS, nextPageToken: "", syncToken: "t1" };
    }
  };
  const { home, rec, schedule, turn, refusedYet } = await homeWithLayers(context, cleanup, "layer-page-whole-cal", "calendar_events", google);
  const calendar = await rec("create", "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", linked_by: home.userId });
  await schedule.note(home.workspaceId, "calendars", String(calendar.id), home.userId);
  context.mock.method(console, "warn", () => {});

  await turn("calendars");
  assert.equal(refusedYet(), true, "the first turn's links' write failed");
  assert.deepEqual(sorted(await rec("list", "events", { where: "=title.startsWith(params.swim)", params: { swim: "Swim" } }), "title"), [], "the failed page left no events");

  await turn("calendars");
  const events = await rec("list", "events", { where: "=title.startsWith(params.swim)", params: { swim: "Swim" } });
  const links = await rec("list", "calendar_events", { where: "=calendar == params.calendar", params: { calendar: calendar.id } });
  assert.deepEqual(sorted(events, "title"), ["Swim 1", "Swim 2", "Swim 3"], "each event made once");
  assert.deepEqual(sorted(links, "external_id"), ["g-1", "g-2", "g-3"], "each linked once by its id there");
  assert.deepEqual(sorted(links, "event"), sorted(events, "id"), "every event made is linked");
});

test("an address book page whose sources' write fails makes no contacts, and its next turn makes each contact once", async (context) => {
  const cleanup = cleanupStack(context);
  const google = {
    usable: () => true, choices: async () => [], actions: async () => [],
    async run() {
      return { expired: false, contacts: CONTACTS, nextPageToken: "", syncToken: "s1" };
    }
  };
  const { home, rec, schedule, turn, refusedYet } = await homeWithLayers(context, cleanup, "layer-page-whole-book", "contact_sources", google);
  const book = await rec("create", "address_books", { name: "My Contacts", provider: "Google", account: "Google Contacts: pat@example.com", external_id: "contactGroups/myContacts", linked_by: home.userId });
  await schedule.note(home.workspaceId, "address_books", String(book.id), home.userId);
  context.mock.method(console, "warn", () => {});

  await turn("address_books");
  assert.equal(refusedYet(), true, "the first turn's sources' write failed");
  assert.deepEqual(sorted(await rec("list", "contacts", { where: "=name.startsWith(params.ana)", params: { ana: "Ana" } }), "name"), [], "the failed page left no contacts");

  await turn("address_books");
  const contacts = await rec("list", "contacts", { where: "=name.startsWith(params.ana)", params: { ana: "Ana" } });
  const sources = await rec("list", "contact_sources", { where: "=address_book == params.book", params: { book: book.id } });
  assert.deepEqual(sorted(contacts, "name"), ["Ana 1", "Ana 2", "Ana 3"], "each contact made once");
  assert.deepEqual(sorted(sources, "external_id"), ["people/c1", "people/c2", "people/c3"], "each kept once by its id there");
  assert.deepEqual(sorted(sources, "contact"), sorted(contacts, "id"), "every contact made has its source");
});

test("a screen's Calendars part syncing a page whose links' write fails makes no events, and its next sync makes each once", async (context) => {
  const cleanup = cleanupStack(context);
  const google = {
    usable: () => true, choices: async () => [], actions: async () => [],
    async run() {
      return { expired: false, events: EVENTS, nextPageToken: "", syncToken: "t1" };
    }
  };
  const { home, rec, refusedYet, apps, member, scriptsOf } = await homeWithLayers(context, cleanup, "layer-page-whole-part", "calendar_events", google);
  const scripts = scriptsOf();
  await apps.createApp(member.actor, { name: "Calendar" }, home.options);
  const app = await apps.find("calendar", home.options);
  await home.knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-calendar"]) });
  const calendar = await rec("create", "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", linked_by: home.userId });
  // The part's Sync, as layerParts.js asks the host for a script row of its own.
  const ctx = { options: home.options, actor: { type: "script", id: "calendars", name: "Calendars" }, via: { kind: "screen", appId: app.id, screen: "main", script: "calendars" } };
  const row = { id: "calendars", kind: "action", appId: app.id, workspaceId: home.workspaceId, key: "calendars", summary: "Calendars" };
  const sync = () => scripts.layerFor("calendars", ctx, row)("sync", [String(calendar.id)]);

  await assert.rejects(sync(), { message: "Connection terminated unexpectedly" });
  assert.equal(refusedYet(), true, "the first sync's links' write failed");
  assert.deepEqual(sorted(await rec("list", "events", { where: "=title.startsWith(params.swim)", params: { swim: "Swim" } }), "title"), [], "the failed page left no events");

  await sync();
  const events = await rec("list", "events", { where: "=title.startsWith(params.swim)", params: { swim: "Swim" } });
  const links = await rec("list", "calendar_events", { where: "=calendar == params.calendar", params: { calendar: calendar.id } });
  assert.deepEqual(sorted(events, "title"), ["Swim 1", "Swim 2", "Swim 3"], "each event made once");
  assert.deepEqual(sorted(links, "external_id"), ["g-1", "g-2", "g-3"], "each linked once by its id there");
});
