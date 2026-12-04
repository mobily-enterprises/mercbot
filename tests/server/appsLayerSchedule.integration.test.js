import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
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
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      asked.push(request);
      const { input } = request;
      if (input.action === "watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2099-01-01T00:00:00.000Z" };
      if (input.action === "changes") return { expired: false, events: input.syncToken === "t-done" ? [] : stand.events, nextPageToken: "", syncToken: "t1" };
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

test("the platform keeps a linked calendar current at its turn, brought forward by a notice or a nudge, with no app", async (context) => {
  const cleanup = cleanupStack(context);
  const provider = google();
  const home = await appsHome(cleanup, { slug: "apps-layer-schedule", extras: { inputs: { "mercbot.app-connected": provider } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { trustMs: Infinity, beforeSave: (...args) => scripts.beforeSave(...args) });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "layer schedule test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => provider, systemContext, webhooks });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, homeBots: async () => [], connected: () => provider, webhooks, layerSchedule: schedule });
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
  const turnIn = async () => Math.round((Date.parse((await link()).next_sync_at) - Date.now()) / 60000);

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
  const watch = provider.asked.find((request) => request.input.action === "watch").input;
  assert.equal(await schedule.notice(watch.address.split("/api/hooks/layers/")[1]), true);
  assert.equal(await schedule.notice("1.2.forged-seal-forged-seal-forged"), false);
  assert.equal(await schedule.runDue(), false);
  assert.deepEqual(await titles(), ["Swim at 4"]);
  assert.ok((await turnIn()) >= 14 && (await turnIn()) <= 15, "its next turn in 15 minutes");

  // An app's nudge does the same; and with the app gone, the platform still keeps the calendar current.
  await later();
  assert.deepEqual(await press("refresh"), { refreshing: true });
  assert.ok((await turnIn()) <= 0, "the nudge brought its turn to now");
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
