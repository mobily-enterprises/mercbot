import { readFileSync } from "node:fs";
import { NO_CONNECTED_APPS, membersOn } from "./appsFeatures.mjs";
import { testServerEnv } from "./testEnv.mjs";
import { createAppsRuntime } from "../../packages/apps/src/server/appsRuntime.js";

// The work a home's apps start by themselves besides jobs (D-338): a date field's due reminder (D-334) and a linked
// calendar's turn on the layers' schedule (D-254), each set up in a test's home, due now, over a connected apps stand-in
// that keeps what it was asked: the notices a reminder sends, and the calendars a turn reads.

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));

/**
 * The connected apps as the apps feature reaches them (`mercbot.app-connected`): a home's people are those dueReminder
 * names (`people`, the homes' owners), every notice is kept (`notices`, each `{ userIds, text }`), and Google answers a
 * calendar's turn with no events, keeping the calendar each turn read (`read`, external ids).
 */
export function unattendedConnected() {
  const notices = [];
  const read = [];
  const people = new Set();
  const connected = Object.freeze({
    ...NO_CONNECTED_APPS,
    usable: () => true,
    mayChange: async () => {},
    members: async () => [...people],
    notifyMembers: async (_call, notice) => {
      notices.push(notice);
      return notice.userIds.length;
    },
    async run(_call, request) {
      const { input } = request;
      if (request.action === "calendar_info.watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      if (request.action === "calendar_info.changes") {
        read.push(String(input.calendarId));
        return { expired: false, events: [], nextPageToken: "", syncToken: "t1" };
      }
      return { stopped: true };
    }
  });
  return { connected, notices, read, people };
}

/**
 * A date field's reminder due now in `home` (appsHome's), over `standIn` (unattendedConnected's): its owner a member, a
 * table whose start time reminds its host an hour before, and one record starting in half an hour. Answers the
 * reminder's id and whether it is marked sent.
 */
export async function dueReminder(home, standIn, { title = "Dentist" } = {}) {
  const { knex, apps, options, userId, workspaceId } = home;
  standIn.people.add(String(userId));
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" })
    .onConflict(["workspace_id", "user_id"]).merge();
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await apps.registry.createTable(owner, {
    key: "appointments",
    fields: [{ key: "title", type: "text" }, { key: "host", type: "person" }, { key: "starts", type: "datetime", remind: { who: "host", before: "1h" } }]
  }, options);
  const starts = new Date(Math.floor((Date.now() + 30 * 60_000) / 60_000) * 60_000).toISOString();
  await apps.gate.create(home.ctx(owner), "appointments", { title, host: String(userId), starts });
  const row = () => knex("app_reminders").where({ workspace_id: workspaceId }).first("id", "sent_at");
  return { reminderId: String((await row()).id), sent: async () => (await row()).sent_at !== null };
}

/**
 * The apps' runtime over `home`'s database, as the apps feature makes it, with `workCheck` (a copy's, or null) and the
 * connected apps `standIn` (unattendedConnected's): the layers' schedule is the runtime's own, which the feature keeps to
 * its background loop. Its scripts' pool closes with `cleanup`.
 */
export function layersRuntime(home, cleanup, { workCheck, standIn }) {
  const runtime = createAppsRuntime({
    resources: home.handles,
    systemContext: () => home.systemContext,
    records: { directory: { listHomeBots: async () => [], homeBotFaces: async () => [], findBot: async () => null, liveMainBot: async () => null }, chats: membersOn(home.knex), rules: { chatBotRule: () => true, personalRule: () => true } },
    anyapi: home.apps.anyapi,
    notices: home.notices,
    env: testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "unattended work layers secret" }),
    homes: home.workspaces,
    publishCheck: null,
    workCheck,
    proposals: null,
    connected: () => standIn.connected
  });
  cleanup.after(() => runtime.scripts.close());
  return runtime;
}

/**
 * A Google calendar linked in `home` by `linkedBy` (its owner by default), on the layers' schedule, its turn come, its
 * tables made through `runtime` (layersRuntime's). Answers its record id, its external id and whether its next turn is
 * ahead.
 */
export async function dueCalendar(home, runtime, { externalId, linkedBy = home.userId }) {
  const { knex, options, userId, workspaceId } = home;
  const apps = runtime;
  await knex("workspace_memberships").insert({ workspace_id: workspaceId, user_id: userId, role_sid: "owner", status: "active" })
    .onConflict(["workspace_id", "user_id"]).merge();
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const eventFields = catalog("events").fields.filter((field) => ["title", "starts", "ends", "status", "notes"].includes(field.key));
  await apps.registry.createTable(owner, { key: "events", fields: eventFields }, options);
  for (const key of ["calendars", "calendar_events"]) await apps.registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  const ctx = { ...home.ctx(owner), layer: true };
  const calendar = await apps.gate.create(ctx, "calendars", { name: "Family", provider: "Google", account: "pat@example.com", external_id: externalId, linked_by: String(linkedBy) });
  const recordId = String(calendar.id);
  await knex("layer_links").insert({ workspace_id: workspaceId, kind: "calendars", record_id: recordId, linked_by_user_id: linkedBy, next_sync_at: knex.raw("now() - interval '1 minute'") });
  const link = () => knex("layer_links").where({ workspace_id: workspaceId, kind: "calendars", record_id: recordId }).first("next_sync_at");
  return { recordId, externalId, turnAhead: async () => (await link()).next_sync_at.getTime() > Date.now() };
}
