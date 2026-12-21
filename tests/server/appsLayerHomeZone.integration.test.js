import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppsRuntime } from "../../packages/apps/src/server/appsRuntime.js";
import * as caldav from "../../packages/bots/src/server/caldavApps.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";

// The layers' own writes (D-254's schedule, D-255's calendars linked from a chat) keep the home's time zone, as every
// other write does (appsRuntime.js `zoned`): a formula their writes work out reads "today" as the home's day. Here a
// calendar's roll-up counts its events from today on (`day >= today()`), worked out in the write's transaction as the
// platform's turn brings an event in, at 00:30 in Rome, still the day before in UTC, on a clock the test sets.

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const NOW = "2026-12-05T23:30:00.000Z";

/** Google as the layer reaches it: one all-day event on the 5th, the day that has just ended in Rome. */
function google() {
  return {
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      const { input } = request;
      if (request.action === "calendar_info.watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      if (request.action === "calendar_info.changes") {
        return { expired: false, events: [{ id: "g-1", etag: "1", title: "Fair", start: "2026-12-05", end: "2026-12-06", cancelled: false, location: "", description: "" }], nextPageToken: "", syncToken: "t1" };
      }
      return { stopped: true };
    }
  };
}

test("the platform's turn of a linked calendar works out today as the home's day, not UTC's", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-layer-home-zone" });
  const { knex, userId, workspaceId, options } = home;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const runtime = createAppsRuntime({
    resources: home.handles,
    systemContext: () => home.systemContext,
    records: { directory: { listHomeBots: async () => [], homeBotFaces: async () => [], findBot: async () => null, liveMainBot: async () => null }, chats: membersOn(knex), rules: { chatBotRule: () => true, personalRule: () => true } },
    anyapi: home.apps.anyapi,
    notices: home.notices,
    env: testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer home zone secret" }),
    homes: home.workspaces,
    publishCheck: null,
    proposals: null,
    connected: () => google()
  });
  cleanup.after(() => runtime.scripts.close());
  const { registry, gate, homeZone } = runtime;
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await homeZone.chooseZone(owner, "Europe/Rome", options);
  await registry.createTable(owner, { key: "events", fields: catalog("events").fields.filter((field) => ["title", "starts", "ends", "status", "notes"].includes(field.key)) }, options);
  for (const key of ["calendars", "calendar_events"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  await registry.addField(owner, "calendars", { key: "upcoming", type: "number", rollup: { from: "calendar_events", link: "calendar", measure: "count", where: "=day >= today()" } }, options);
  const ctx = { ...home.ctx(owner), layer: true };
  const calendar = await gate.create(ctx, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", linked_by: String(userId) });
  await knex("layer_links").insert({ workspace_id: workspaceId, kind: "calendars", record_id: String(calendar.id), linked_by_user_id: userId, next_sync_at: knex.raw("now() - interval '1 minute'") });

  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(NOW) });
  await runtime.layerSchedule.runDue();
  context.mock.timers.reset();

  const tables = await registry.loadTables(options);
  const fieldOf = (table, key) => tables.find((entry) => entry.key === table).fields.find((field) => field.key === key).id;
  const [link] = (await gate.read(home.ctx(owner), "calendar_events", { page: { size: 10, number: 1 } })).records;
  assert.equal(link?.[fieldOf("calendar_events", "day")], "2026-12-05", "the event came in");
  const synced = await gate.get(home.ctx(owner), "calendars", String(calendar.id));
  assert.equal(synced[fieldOf("calendars", "upcoming")], 0, "on the 6th in Rome, the 5th's event is past");
});

// A CalDAV calendar's floating time ("09:00", no TZID, no Z) is the home's: the layer asks a calendar's changes with the
// home's time zone, so the event is kept at 09:00 there, never at 09:00 on the server's clock (quality pass,
// 2026-12-06). A home with no zone of its own is on UTC, as before. The stand-in server holds the event; the CalDAV
// connector reads it as the bots' calendar tool asks it (calendarTools.js `syncCall`).

const FAMILY = `${DAV_HOME}family/`;
const FLOATING_NOW = "2026-12-06T00:00:00.000Z";
const breakfast = ["BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:breakfast", "DTSTART:20261210T090000", "DTEND:20261210T100000", "SUMMARY:Breakfast", "END:VEVENT", "END:VCALENDAR", ""].join("\r\n");

/** CalDAV as the layer reaches it, over the stand-in server: changes as the calendar tool asks them, no live notices. */
function caldavConnected(server) {
  const key = { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME };
  const asked = [];
  return {
    asked,
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      asked.push({ ...request.input, action: request.action });
      const { action, calendarId, syncToken, pageToken, timezone } = { ...request.input, action: request.action };
      if (request.app !== "caldav") return { error: "Only CalDAV is connected" };
      if (action === "calendar_info.changes") return caldav.calendarChanges(key, { calendarId, syncToken, pageToken, ...(timezone ? { timeZone: timezone } : {}) });
      if (action === "calendar_info.watch") return { none: true };
      return { stopped: true };
    }
  };
}

/** A home with the calendar tables, its zone `zone` (none: UTC), its runtime over the CalDAV stand-in. */
async function floatingHome(cleanup, slug, zone) {
  const home = await appsHome(cleanup, { slug });
  const { knex, userId, workspaceId, options } = home;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const server = fakeDav();
  server.put("/cal/pat/family/breakfast.ics", breakfast);
  const connected = caldavConnected(server);
  const runtime = createAppsRuntime({
    resources: home.handles,
    systemContext: () => home.systemContext,
    records: { directory: { listHomeBots: async () => [], homeBotFaces: async () => [], findBot: async () => null, liveMainBot: async () => null }, chats: membersOn(knex), rules: { chatBotRule: () => true, personalRule: () => true } },
    anyapi: home.apps.anyapi,
    notices: home.notices,
    env: testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer floating zone secret" }),
    homes: home.workspaces,
    publishCheck: null,
    proposals: null,
    connected: () => connected
  });
  cleanup.after(() => runtime.scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  if (zone) await runtime.homeZone.chooseZone(owner, zone, options);
  await runtime.registry.createTable(owner, { key: "events", fields: catalog("events").fields.filter((field) => ["title", "starts", "ends", "status", "notes"].includes(field.key)) }, options);
  for (const key of ["calendars", "calendar_events"]) await runtime.registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  /** The home's events as [title, starts, ends]. */
  const events = async () => {
    const tables = await runtime.registry.loadTables(options);
    const fieldOf = (key) => tables.find((entry) => entry.key === "events").fields.find((field) => field.key === key).id;
    const { records } = await runtime.gate.read(home.ctx(owner), "events", { page: { size: 10, number: 1 } });
    return records.map((record) => [record[fieldOf("title")], record[fieldOf("starts")], record[fieldOf("ends")]]);
  };
  return { home, runtime, owner, connected, events };
}

test("the platform's turn of a linked CalDAV calendar keeps a floating time at that time in the home's zone", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, runtime, owner, connected, events } = await floatingHome(cleanup, "apps-layer-floating-turn", "Pacific/Auckland");
  const ctx = { ...home.ctx(owner), layer: true };
  const calendar = await runtime.gate.create(ctx, "calendars", { name: "Family", provider: "CalDAV", account: "pat", external_id: FAMILY, linked_by: String(home.userId) });
  await home.knex("layer_links").insert({ workspace_id: home.workspaceId, kind: "calendars", record_id: String(calendar.id), linked_by_user_id: home.userId, next_sync_at: home.knex.raw("now() - interval '1 minute'") });

  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(FLOATING_NOW) });
  await runtime.layerSchedule.runDue();
  context.mock.timers.reset();

  // 09:00 on the 10th in Auckland (NZDT, UTC+13) is 20:00 UTC on the 9th.
  assert.deepEqual(await events(), [["Breakfast", "2026-12-09T20:00:00.000Z", "2026-12-09T21:00:00.000Z"]]);
  assert.deepEqual(connected.asked.filter((input) => input.action === "calendar_info.changes").map((input) => input.timezone), ["Pacific/Auckland"]);
});

test("a CalDAV calendar linked from a chat keeps a floating time at that time in the home's zone", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, runtime, connected, events } = await floatingHome(cleanup, "apps-layer-floating-link", "Pacific/Auckland");
  const bot = home.ctx({ type: "bot", id: "7", name: "Planner" });

  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(FLOATING_NOW) });
  await runtime.homeLayers.linkCalendar(bot, String(home.userId), { provider: "CalDAV", account: "pat", id: FAMILY, name: "Family" });
  context.mock.timers.reset();

  assert.deepEqual(await events(), [["Breakfast", "2026-12-09T20:00:00.000Z", "2026-12-09T21:00:00.000Z"]]);
  assert.deepEqual(connected.asked.filter((input) => input.action === "calendar_info.changes").map((input) => input.timezone), ["Pacific/Auckland"]);
});

test("a home with no time zone of its own keeps a CalDAV calendar's floating time on UTC", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, runtime, events } = await floatingHome(cleanup, "apps-layer-floating-utc", "");
  const bot = home.ctx({ type: "bot", id: "7", name: "Planner" });

  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(FLOATING_NOW) });
  await runtime.homeLayers.linkCalendar(bot, String(home.userId), { provider: "CalDAV", account: "pat", id: FAMILY, name: "Family" });
  context.mock.timers.reset();

  assert.deepEqual(await events(), [["Breakfast", "2026-12-10T09:00:00.000Z", "2026-12-10T10:00:00.000Z"]]);
});
