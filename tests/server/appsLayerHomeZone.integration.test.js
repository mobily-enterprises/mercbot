import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createAppsRuntime } from "../../packages/apps/src/server/appsRuntime.js";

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
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      const { input } = request;
      if (input.action === "watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      if (input.action === "changes") {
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
    records: { directory: { listHomeBots: async () => [], homeBotFaces: async () => [], findBot: async () => null }, chats: membersOn(knex), rules: { chatBotRule: () => true, personalRule: () => true } },
    anyapi: home.apps.anyapi,
    notices: home.notices,
    env: testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer home zone secret" }),
    homes: home.workspaces,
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
