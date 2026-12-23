import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { ownedHandles } from "../support/ownedHandles.mjs";
import { queriesAndAnswer } from "../support/queryCount.mjs";
import { requestContextOptions } from "../support/requestContextOptions.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { seal } from "../../packages/account/src/server/vaultCrypto.js";
import { createAccountLayers } from "../../packages/apps/src/server/accountLayers.js";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createCalendarSync } from "../../packages/apps/src/server/calendarSync.js";
import { createContactsSync } from "../../packages/apps/src/server/contactsSync.js";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { layerAsk, layerRecords } from "../../packages/apps/src/server/layerAccess.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { createAccounts } from "../../packages/integrations/src/server/accounts.js";
import { connectionsWith } from "../support/sealedValues.mjs";
import { INTEGRATIONS_OWNS } from "../../packages/integrations/src/server/IntegrationsFeature.js";
import { PROVIDERS } from "../../packages/integrations/src/server/oauth.js";

// Removing a Google account forgets what the home kept through it (D-315), on the test database: every calendar and
// address book linked through the account is unlinked, its Google notices stopped, and its events, contacts, their links
// and sources, their Activity and the calendar or book itself deleted, not put away. What came through another account,
// a calendar a person unlinked before (kept as the home's own) and the home's own events stay. A stand-in answers for
// Google Calendar and Google Contacts as appConnected.js's `run` does, and one for Google's revocation endpoint. The
// removal test's subtests are the ordered steps of one home losing its accounts, each starting where the one before
// left it (the calendar account gone, then the contacts account, then a sync racing each): a failure is read from the
// first subtest that fails.

const VAULT = randomBytes(32).toString("base64");
const CATALOGUE = Object.freeze([
  { id: "google-calendar", name: "Google Calendar", oauth: { provider: "google", scopes: [] } },
  { id: "google-contacts", name: "Google Contacts", oauth: { provider: "google", scopes: [] } }
]);

/** Each calendar's events and each book's contacts, by their id at Google. */
const CALENDARS = Object.freeze({
  "family@group": [{ id: "f-1", title: "Swim" }, { id: "f-2", title: "Dentist" }],
  "work@group": [{ id: "w-1", title: "Standup" }],
  "old@group": [{ id: "o-1", title: "Old trip" }],
  "trip@group": [{ id: "t-1", title: "Ski week" }]
});
const BOOKS = Object.freeze({
  "pat-book": [{ id: "people/p1", name: "Ann Lee" }, { id: "people/p2", name: "Bo Ray" }],
  "sam-book": [{ id: "people/s1", name: "Cy Fox" }],
  "pat-work-book": [{ id: "people/w1", name: "Di Kim" }]
});

/** Google Calendar and Google Contacts as the layers reach them, each request kept. */
function google() {
  const asked = [];
  return {
    asked,
    usable: () => true,
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      asked.push(request);
      const { action, input } = request;
      if (action === "calendar_info.watch") return { channelId: input.channelId, resourceId: `res-${input.calendarId}`, ends: "2099-01-01T00:00:00.000Z" };
      if (action === "calendar_info.stop") return { stopped: true };
      if (action === "calendar_info.changes") {
        const events = CALENDARS[input.calendarId].map((event) => ({
          ...event, etag: "1", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", cancelled: false, location: "", description: ""
        }));
        return { expired: false, events, nextPageToken: "", syncToken: "t1" };
      }
      if (action === "contacts_info.changes") {
        const contacts = BOOKS[input.bookId].map((contact) => ({
          ...contact, etag: "1", removed: false, firstName: "", lastName: "", emails: [], phones: [], organisation: "", role: "", address: "", birthday: null
        }));
        return { expired: false, contacts, nextPageToken: "", syncToken: "s1" };
      }
      throw new Error(`unexpected ${action}`);
    }
  };
}

test("removing a Google account forgets what the home's calendars and address books kept through it", async (context) => {
  const cleanup = cleanupStack(context);
  const provider = google();
  const home = await appsHome(cleanup, { slug: "account-forgets", extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options, workspaceId } = home;
  const { resources, registry, gate, anyapi, systemContext } = appsParts(home, { context });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "account forgets test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const homeZone = createHomeZone({ resources });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, homeZone, webhooks });
  const catalog = createTableCatalog({ registry, gate });
  const forgetting = createAccountLayers({ anyapi, gate, registry, connected: () => provider, systemContext, schedule, homeZone, auditEvents: resources.auditEvents });
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const ctx = home.ctx(owner);
  await catalog.ensureTable(ctx, "calendar_events");
  await catalog.ensureTable(ctx, "contact_sources");
  const tables = await registry.loadTables(options);
  const tableOf = (key) => tables.find((table) => !table.obsolete && table.key === key);
  const layerCtx = { options, actor: { type: "system", id: null, name: "Layers" }, via: { kind: "layer" }, person: String(userId) };
  const rec = layerRecords(gate, layerCtx, tables);
  const ask = (providers) => layerAsk({ connected: () => provider, systemContext }, { workspaceId, actorOf: () => String(userId), providers, missing: "no one" });
  const notices = { address: async (_provider, id) => schedule.address(workspaceId, id), token: (id) => webhooks.seal(`calendar ${id}`) };
  const calendars = createCalendarSync({ rec, ask: ask({ Google: "google-calendar" }), notices, schedule: schedule.forHome(workspaceId, "calendars"), zone: () => homeZone.zoneOf(options) });
  const books = createContactsSync({ rec, ask: ask({ Google: "google-contacts" }), schedule: schedule.forHome(workspaceId, "address_books") });

  // Pat's family calendar and address book, Sam's work calendar and book, Pat's old calendar unlinked by a person before,
  // and an event the home made itself.
  const linkCalendar = (account, externalId, name) => calendars.link({ provider: "Google", account, externalId, name, linkedBy: String(userId) });
  const family = (await linkCalendar("pat@example.com", "family@group", "Family")).calendar;
  const work = (await linkCalendar("Work · sam@example.com", "work@group", "Work")).calendar;
  const old = (await linkCalendar("pat@example.com", "old@group", "Old")).calendar;
  await calendars.unlink(old.id);
  const patsBook = (await books.link({ provider: "Google", account: "Google Contacts: pat@example.com", externalId: "pat-book", name: "My Contacts", linkedBy: String(userId) })).book;
  await books.link({ provider: "Google", account: "Google Contacts: sam@example.com", externalId: "sam-book", name: "My Contacts", linkedBy: String(userId) });
  await rec("create", "events", { title: "Home party", starts: "2030-05-01T18:00:00.000Z", status: "Confirmed" });

  /** A table's records by a field, put-away ones too, as every reader of the home's records could find them. */
  const all = async (key, field) => {
    const table = tableOf(key);
    const id = table.fields.find((entry) => entry.key === field).id;
    const { records } = await gate.read(ctx, key, { page: { size: 100, number: 1 }, includeObsolete: true });
    return records.map((record) => record[id]).sort();
  };
  const familyChannel = (await rec("get", "calendars", family.id)).channel_id;
  const familyEvents = (await rec("list", "calendar_events", { where: "=calendar == params.id", params: { id: family.id } })).map((link) => String(link.event));
  assert.deepEqual(await all("events", "title"), ["Dentist", "Home party", "Old trip", "Standup", "Swim"], "the home's events before");
  /** How many Activity entries the family calendar's events have. */
  const familyActivity = async () => Number((await knex("audit_events").where({ workspace_id: workspaceId, table_id: tableOf("events").id }).whereIn("record_id", familyEvents).count({ count: "*" }))[0].count);
  assert.equal(await familyActivity(), 2, "each made with its Activity entry");

  // The integrations' connections as IntegrationsFeature wires them, Pat's Google Calendar and Google Contacts accounts
  // in the home, and a stand-in for Google's revocation endpoint.
  const { features } = await ownedHandles(knex, context, { "mercbot.integrations": INTEGRATIONS_OWNS });
  const integrations = features["mercbot.integrations"];
  const revoked = [];
  const connections = connectionsWith({
    resources: integrations.resources,
    accounts: createAccounts({ pluginAccounts: integrations.resources.pluginAccounts, systemContext: integrations.systemContext }),
    catalogue: CATALOGUE,
    env: { APP_PUBLIC_URL: "https://copy.test", MERCBOT_VAULT_KEY: VAULT },
    providers: PROVIDERS,
    oauthClient: { revoke: async (_provider, token) => revoked.push(token) },
    systemContext: integrations.systemContext,
    forgetSynced: (account, homeId) => forgetting.forgetAccount(homeId, account)
  });
  const tokens = seal({ access: "access-1", refresh: "refresh-1" }, Buffer.from(VAULT, "base64"));
  const account = (pluginId) => ({ id: "1", pluginId, label: "pat@example.com", userId: String(userId), tokens, bridgeRef: null });
  const asPat = requestContextOptions({ user: { id: String(userId) }, workspace: { id: workspaceId } });

  await context.test("removing the Google Calendar account unlinks its calendar, stopping Google's notices, and deletes its events and their links", async () => {
    const before = provider.asked.length;
    await connections.withdraw(account("google-calendar"), asPat);
    assert.deepEqual(provider.asked.slice(before).filter((request) => request.action === "calendar_info.stop").map((request) => [request.app, request.account, request.input.channelId]),
      [["google-calendar", "pat@example.com", familyChannel]]);
    assert.deepEqual((await all("calendars", "name")), ["Old", "Work"]);
    assert.deepEqual(await all("events", "title"), ["Home party", "Old trip", "Standup"]);
    assert.deepEqual(await rec("list", "calendar_events", { where: "=calendar == params.id", params: { id: family.id } }), []);
    assert.deepEqual(revoked, ["refresh-1"], "then its key withdrawn at Google");
  });

  await context.test("the deleted calendar's events leave no Activity behind, and the calendar leaves the schedule", async () => {
    assert.equal(await familyActivity(), 0);
    const onSchedule = (await knex("layer_links").where({ workspace_id: workspaceId, kind: "calendars" }).orderBy("record_id")).map((row) => String(row.record_id));
    assert.deepEqual(onSchedule, [String(work.id)]);
  });

  await context.test("removing the Google Contacts account deletes its address book, its contacts and their sources", async () => {
    await connections.withdraw(account("google-contacts"), asPat);
    assert.deepEqual(await all("contacts", "name"), ["Cy Fox"]);
    assert.deepEqual((await all("address_books", "account")), ["Google Contacts: sam@example.com"]);
    assert.deepEqual(await rec("list", "contact_sources", { where: "=address_book == params.id", params: { id: patsBook.id } }), []);
  });

  /**
   * A layer's sync under way as the account goes: Google's page read, then, before the sync writes it, the account's
   * copies forgotten (as a removal on another server does while this sync holds the lease), then the page written.
   */
  const raceAsk = (providers, pluginId, action) => async (owner, asked, input) => {
    const answer = await ask(providers)(owner, asked, input);
    if (asked === action) await forgetting.forgetAccount(workspaceId, { pluginId, label: "pat@example.com" });
    return answer;
  };

  await context.test("a sync of a calendar under way as its account goes writes none of the page it read", async () => {
    const trip = (await linkCalendar("pat@example.com", "trip@group", "Trip")).calendar;
    assert.deepEqual(await all("events", "title"), ["Home party", "Old trip", "Ski week", "Standup"], "its event in, as linked");
    const racing = createCalendarSync({
      rec,
      ask: raceAsk({ Google: "google-calendar" }, "google-calendar", "calendar_info.changes"),
      notices,
      schedule: schedule.forHome(workspaceId, "calendars"),
      zone: () => homeZone.zoneOf(options),
      together: rec.together
    });
    assert.deepEqual(await racing.sync(trip.id), { changed: 0, done: true, total: 0, unlinked: true });
    assert.deepEqual(await all("events", "title"), ["Home party", "Old trip", "Standup"]);
    assert.deepEqual(await rec("list", "calendar_events", { where: "=calendar == params.id", params: { id: trip.id } }), []);
  });

  await context.test("a sync of an address book under way as its account goes writes none of the page it read", async () => {
    const workBook = (await books.link({ provider: "Google", account: "Google Contacts: pat@example.com", externalId: "pat-work-book", name: "Work", linkedBy: String(userId) })).book;
    assert.deepEqual(await all("contacts", "name"), ["Cy Fox", "Di Kim"], "its contact in, as linked");
    const racing = createContactsSync({
      rec,
      ask: raceAsk({ Google: "google-contacts" }, "google-contacts", "contacts_info.changes"),
      schedule: schedule.forHome(workspaceId, "address_books"),
      together: rec.together
    });
    assert.deepEqual(await racing.sync(workBook.id), { changed: 0, done: true, total: 0, unlinked: true });
    assert.deepEqual(await all("contacts", "name"), ["Cy Fox"]);
    assert.deepEqual(await rec("list", "contact_sources", { where: "=address_book == params.id", params: { id: workBook.id } }), []);
  });

  await context.test("an account of an app with no calendars or address books reads none of the home's records", async () => {
    const { answer, queries } = await queriesAndAnswer(knex, () => forgetting.forgetAccount(workspaceId, { pluginId: "gmail", label: "pat@example.com" }));
    assert.deepEqual([answer, queries], [{ calendars: 0, books: 0, records: 0 }, 0]);
  });
});
