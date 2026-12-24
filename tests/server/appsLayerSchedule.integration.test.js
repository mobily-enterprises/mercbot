import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";

// The layers' schedule (D-254) on the test database: a calendar linked by an app joins the platform's schedule, which
// keeps it current at its turn as the person who linked it, with no app's job, and with the app gone; a provider's
// notice at the calendar's sealed address, or an app's `layers.refresh`, brings its turn forward to now; a calendar no
// longer linked leaves the schedule. A stand-in for Google answers as appConnected.js's `run` does.

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const swim = (etag, title) => ({ id: "g-1", etag, title, start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", cancelled: false, location: "", description: "" });

/** Google as the layer reaches it, each request kept: its calendar's changes, and its notices opened and stopped. */
function google() {
  const asked = [];
  const stand = {
    asked,
    events: [swim("1", "Swim")],
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      asked.push(request);
      const { input } = request;
      if (request.action === "calendar_info.watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      if (request.action === "calendar_info.changes") return { expired: false, events: input.syncToken === "t-done" ? [] : stand.events, nextPageToken: "", syncToken: "t1" };
      return { stopped: true };
    }
  };
  return stand;
}

const SCRIPTS = [
  {
    key: "link_one",
    kind: "action",
    summary: "Links a calendar.",
    code: "async function main(input) { return calendars.link(input); }",
    tests: [{ name: "links it", input: { provider: "Google" }, calendars: { link: { id: "1", done: true } }, expect: { id: "1", done: true } }]
  },
  {
    key: "refresh",
    kind: "action",
    summary: "Asks for the calendars to be brought up to date now.",
    code: "async function main() { return layers.refresh(\"calendars\"); }",
    tests: [{ name: "nudges", input: {}, layers: { refresh: { refreshing: true } }, expect: { refreshing: true } }]
  }
];

/** A home whose Calendar app's button links a calendar (Google's stand-in), with the schedule and the test's reads of it. */
async function calendarHome(context, slug) {
  const cleanup = cleanupStack(context);
  const provider = google();
  const home = await appsHome(cleanup, { slug, extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer schedule test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, homeZone: createHomeZone({ resources }), webhooks });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, connected: () => provider, webhooks, layerSchedule: schedule });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "events", fields: catalog("events").fields.filter((field) => ["title", "starts", "ends", "status", "notes"].includes(field.key)) }, options);
  for (const key of ["calendars", "calendar_events"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  await apps.createApp(owner, { name: "Calendar" }, options);
  for (const entry of SCRIPTS) assert.deepEqual((await scripts.save(owner, "calendar", entry, options)).errors, [], entry.key);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "calendar", {}, options);
  const app = await apps.find("calendar", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-calendar"]) });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const press = (key, input = {}) => scripts.runNamed("action", app.id, key, input, { kind: "button" }, null, options, { confirms: [] });
  const ctx = home.ctx(owner);
  const titleField = (await registry.loadTables(options)).find((table) => table.key === "events").fields.find((field) => field.key === "title");
  const titles = async () => (await gate.read(ctx, "events", { page: { size: 50, number: 1 } })).records.map((record) => record[titleField.id]);
  const link = () => knex("layer_links").where({ workspace_id: home.workspaceId }).first();
  const later = () => knex("layer_links").where({ workspace_id: home.workspaceId }).update({ next_sync_at: knex.raw("now() + interval '1 hour'") });
  // The schedule's turns are on the database's clock: what a step set is between that clock's time before it and after it.
  const databaseNow = async () => new Date((await knex.raw("select clock_timestamp() as at")).rows[0].at).getTime();
  const turnSet = async (step) => {
    const from = await databaseNow();
    await step();
    const to = await databaseNow();
    return { from, to, at: new Date((await link()).next_sync_at).getTime() };
  };
  return { provider, home, knex, userId, gate, schedule, app, press, ctx, titles, link, later, turnSet };
}

test("the platform keeps a linked calendar current at its turn, brought forward by a notice or a nudge, with no app", async (context) => {
  const { provider, home, knex, userId, gate, schedule, app, press, ctx, titles, link, later, turnSet } = await calendarHome(context, "apps-layer-schedule");
  const MINUTES_15 = 15 * 60_000;

  // Linked by the app's button: the calendar joins the schedule, as the person who linked it.
  const linked = await press("link_one", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family" });
  assert.deepEqual([(await link()).kind, (await link()).record_id, String((await link()).linked_by_user_id)], ["calendars", String(linked.id), String(userId)]);
  assert.deepEqual(await titles(), ["Swim"]);

  // Not its turn: the loop leaves it.
  await later();
  provider.events = [swim("2", "Swim at 4")];
  const before = provider.asked.length;
  assert.equal(await schedule.runDue(), false);
  assert.equal(provider.asked.length, before, "nothing asked of Google before its turn");

  // A notice at its sealed address brings its turn forward; the loop then brings it up to date and sets its next turn.
  const watch = provider.asked.find((request) => request.action === "calendar_info.watch").input;
  assert.equal(await schedule.notice(watch.address.split("/api/hooks/layers/")[1]), true);
  assert.equal(await schedule.notice("1.2.forged-seal-forged-seal-forged"), false);
  const brought = await turnSet(async () => assert.equal(await schedule.runDue(), false));
  assert.deepEqual(await titles(), ["Swim at 4"]);
  assert.ok(brought.at >= brought.from + MINUTES_15 && brought.at <= brought.to + MINUTES_15, `its next turn 15 minutes after it was brought up to date: ${JSON.stringify(brought)}`);

  // An app's nudge does the same; and with the app gone, the platform still keeps the calendar current.
  await later();
  const nudged = await turnSet(async () => assert.deepEqual(await press("refresh"), { refreshing: true }));
  assert.ok(nudged.at >= nudged.from && nudged.at <= nudged.to, `the nudge brought its turn to now: ${JSON.stringify(nudged)}`);
  await knex("apps").where({ id: app.id }).del();
  provider.events = [swim("3", "Swim at 5")];
  await schedule.runDue();
  assert.deepEqual(await titles(), ["Swim at 5"]);

  // A calendar no longer linked leaves the schedule at its turn.
  await gate.update({ ...ctx, layer: true }, "calendars", String(linked.id), { provider: "This app" });
  await schedule.nudge(home.workspaceId, "calendars");
  await schedule.runDue();
  assert.equal(await link(), undefined);
});

// A notice is only a hint that a calendar changed (D-254), and its address may be called by anyone who has it: however
// many notices come, they bring one calendar's turn forward at most once a minute, and an address whose calendar is
// on no schedule is no address.
test("notices bring a calendar's turn forward at most once a minute, and an address with no linked calendar takes none", async (context) => {
  const { provider, home, knex, schedule, press, link, later } = await calendarHome(context, "apps-layer-notices");
  await press("link_one", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family" });
  const token = provider.asked.find((request) => request.action === "calendar_info.watch").input.address.split("/api/hooks/layers/")[1];
  const changes = () => provider.asked.filter((request) => request.action === "calendar_info.changes").length;
  const flood = async () => {
    for (let call = 0; call < 200; call += 1) assert.equal(await schedule.notice(token), true);
  };
  await later();

  await context.test("200 notices in a minute bring its turn forward once", async () => {
    const before = changes();
    await flood();
    await schedule.runDue();
    await flood();
    await schedule.runDue();
    assert.equal(changes() - before, 1);
  });

  await context.test("a minute after its last turn a notice brings it forward again", async () => {
    // Its last turn a minute and a second ago: the next one is 15 minutes after it.
    await knex("layer_links").where({ workspace_id: home.workspaceId }).update({ next_sync_at: knex.raw("now() + interval '13 minutes 59 seconds'") });
    const before = changes();
    assert.equal(await schedule.notice(token), true);
    await schedule.runDue();
    assert.equal(changes() - before, 1);
  });

  await context.test("a sealed address whose calendar is on no schedule takes no notice", async () => {
    const other = schedule.address(home.workspaceId, "424242").split("/api/hooks/layers/")[1];
    assert.equal(await schedule.notice(other), false);
    await knex("layer_links").where({ workspace_id: home.workspaceId }).del();
    assert.equal(await link(), undefined);
    assert.equal(await schedule.notice(token), false);
  });
});

// The platform's turn of a linked address book writes its contacts as a page at a time (createMany, updateMany,
// markObsoleteMany), as the layer itself reads and writes them (layerAccess.js), with no app's job: new contacts come in
// with their sources, a changed one changes, one gone from the book is put away.
test("the platform keeps a linked address book current at its turn: contacts made, changed and put away", async (context) => {
  const cleanup = cleanupStack(context);
  const person = (id, etag, name, extra = {}) => ({ id, etag, removed: false, name, firstName: "", lastName: "", emails: [`${id}@example.com`], phones: [], organisation: "", role: "", address: "", birthday: null, ...extra });
  const book = { contacts: [person("c1", "1", "Ana"), person("c2", "1", "Ben")], token: "s1" };
  const provider = {
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      if (request.action !== "contacts_info.changes") throw new Error(`unexpected ${request.action}`);
      return { expired: false, contacts: book.contacts, nextPageToken: "", syncToken: book.token };
    }
  };
  const home = await appsHome(cleanup, { slug: "apps-layer-schedule-books", extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options } = home;
  const { resources, registry, gate, systemContext } = appsParts(home, { context });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer schedule books secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, homeZone: createHomeZone({ resources }), webhooks });
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "organisations", fields: catalog("organisations").fields.filter((field) => field.key === "name") }, options);
  const contactFields = ["name", "first_name", "last_name", "email", "phone", "organisation", "role", "address", "birthday", "comes_from"];
  await registry.createTable(owner, { key: "contacts", fields: catalog("contacts").fields.filter((field) => contactFields.includes(field.key)) }, options);
  for (const key of ["address_books", "contact_sources"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  const ctx = { ...home.ctx(owner), layer: true };
  const made = await gate.create(ctx, "address_books", { name: "My Contacts", provider: "Google", account: "Google Contacts: pat@example.com", external_id: "contactGroups/myContacts", linked_by: String(userId) });
  await schedule.note(home.workspaceId, "address_books", String(made.id), String(userId));
  const tables = await registry.loadTables(options);
  const nameField = tables.find((table) => table.key === "contacts").fields.find((field) => field.key === "name");
  const names = async () => (await gate.read(home.ctx(owner), "contacts", { page: { size: 50, number: 1 } })).records.map((record) => record[nameField.id]).sort();
  const sources = async () => (await gate.read(home.ctx(owner), "contact_sources", { page: { size: 50, number: 1 } })).records.length;

  // Its turn (a new link's first is 15 minutes away, layerSchedule.js `note`), brought to now.
  await schedule.nudge(home.workspaceId, "address_books");
  await schedule.runDue();
  assert.deepEqual([await names(), await sources()], [["Ana", "Ben"], 2], "the book's contacts come in, each with its source");

  book.contacts = [person("c1", "2", "Ana Ruiz"), { ...person("c2", "2", "Ben"), removed: true }];
  book.token = "s2";
  await schedule.nudge(home.workspaceId, "address_books");
  await schedule.runDue();
  assert.deepEqual(await names(), ["Ana Ruiz"], "a changed contact changes, and one gone from the book is put away");
});
