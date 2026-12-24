import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWatches } from "../../packages/apps/src/server/watches.js";
import { createAppWebhooks } from "../../packages/apps/src/server/appWebhooks.js";
import { createLayerParts } from "../../packages/apps/src/server/layerParts.js";
import { createLayerSchedule } from "../../packages/apps/src/server/layerSchedule.js";

// The calendar layer (D-246) as an app's scripts use it, on the test database: `calendars.available()` lists the home's
// Google and Outlook calendars the app may use, `calendars.link` links one into the home's shared calendars with its
// events and its live notices at the app's webhook, and a job watching the shared calendar_notices syncs the calendar a
// notice names only when it carries the token the server sealed for that calendar. Stand-ins for Google and Outlook
// answer as appConnected.js's `run` does. The calendars are linked once, in the test's own steps; each check after a step
// reads what that step did, and none reads what another check did.

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const EVENTS = [
  { id: "g-1", etag: "1", title: "Swim", start: "2030-03-04T15:00:00Z", end: "2030-03-04T16:00:00Z", cancelled: false, location: "", description: "" },
  { id: "g-2", etag: "1", title: "Fair", start: "2030-03-06", end: "2030-03-07", cancelled: false, location: "", description: "" }
];

/** Google and Outlook as apps' scripts reach them, each request kept. */
function providers() {
  const asked = [];
  let events = EVENTS;
  return {
    asked,
    setEvents: (next) => { events = next; },
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    async run(_call, request) {
      asked.push(request);
      const { app, action, input } = request;
      const [tool, sub] = action.split(".");
      if (tool !== "calendar_info") throw new Error(`unexpected ${action}`);
      if (sub === "calendars") {
        return app === "outlook"
          ? { accounts: [{ account: "pat@work.example", calendars: [{ id: "cal-1", name: "Work", primary: true, access: "writer", colour: "#e74856" }] }] }
          : { accounts: [{ account: "pat@example.com", calendars: [{ id: "family@group", name: "Family", access: "owner", colour: "#9fe1e7" }] }] };
      }
      if (sub === "watch") return { channelId: input.channelId, resourceId: "res-1", ends: "2030-03-11T00:00:00.000Z" };
      if (sub === "changes") return { expired: false, events, nextPageToken: "", syncToken: "t1" };
      return { stopped: true };
    }
  };
}

const SCRIPTS = [
  {
    key: "pick",
    kind: "action",
    summary: "Lists the calendars to link.",
    code: "async function main() { return calendars.available(); }",
    tests: [{ name: "lists them", input: {}, calendars: { available: { calendars: [], problems: [] } }, expect: { calendars: [], problems: [] } }]
  },
  {
    key: "link_one",
    kind: "action",
    summary: "Links a calendar.",
    code: "async function main(input) { return calendars.link(input); }",
    tests: [{ name: "links it", input: { provider: "Google" }, calendars: { link: { id: "1", done: true } }, expect: { id: "1", done: true } }]
  },
  {
    key: "new_events",
    kind: "action",
    summary: "Chooses the calendar new events go to.",
    code: "async function main(input) { return calendars.newEvents(input.id); }",
    tests: [{ name: "chooses it", input: { id: "1" }, calendars: { newEvents: { newEvents: "1" } }, expect: { newEvents: "1" } }]
  },
  {
    key: "take_notices",
    kind: "job",
    summary: "Takes the providers' notices.",
    settings: { watch: { table: "calendar_notices", on: "create" } },
    code: "async function main(input) { return calendars.takeNotices(input.changes.map((change) => change.record)); }",
    tests: [{ name: "takes them", input: { changes: [] }, calendars: { takeNotices: { synced: [], refused: 0 } }, expect: { synced: [], refused: 0 } }]
  }
];

test("an app's scripts list, link and keep a calendar in sync through the calendar layer", async (context) => {
  const cleanup = cleanupStack(context);
  const google = providers();
  const home = await appsHome(cleanup, { slug: "apps-calendar-layer", extras: { inputs: { "mercbot.app-connected": google } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, { context, rules: () => scripts });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "calendar layer test secret" });
  const webhooks = createAppWebhooks({ resources, systemContext, gate, env });
  const schedule = createLayerSchedule({ resources, gate, registry, connected: () => google, systemContext, homeZone: createHomeZone({ resources }), webhooks });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, connected: () => google, webhooks, layerSchedule: schedule });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  const events = catalog("events");
  await registry.createTable(owner, { key: "events", fields: events.fields.filter((field) => ["title", "starts", "ends", "status", "notes"].includes(field.key)) }, options);
  for (const key of ["calendars", "calendar_events", "calendar_notices"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  await apps.createApp(owner, { name: "Calendar" }, options);
  for (const entry of SCRIPTS) assert.deepEqual((await scripts.save(owner, "calendar", entry, options)).errors, [], entry.key);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "calendar", {}, options);
  const app = await apps.find("calendar", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-calendar", "outlook"]) });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const press = (key, input = {}) => scripts.runNamed("action", app.id, key, input, { kind: "button" }, null, options, { confirms: [] });
  const ctx = home.ctx(owner);
  const read = async (table) => (await gate.read(ctx, table, { page: { size: 50, number: 1 } })).records;
  const tables = await registry.loadTables(options);
  const byKey = (table, record) => {
    const fields = tables.find((entry) => entry.key === table).fields;
    return Object.fromEntries(fields.map((field) => [field.key, record.values?.[field.id] ?? record[field.id] ?? null]));
  };

  // The picker's list: every calendar the app may use, each with its colour, none linked yet.
  const listed = await press("pick");
  await context.test("the picker lists every calendar the app may use, each with its colour, none linked yet", async () => {
    assert.deepEqual(listed.calendars.map((entry) => [entry.provider, entry.account, entry.id, entry.colour, entry.linked]), [
      ["Google", "pat@example.com", "family@group", "#9fe1e7", null],
      ["Outlook", "pat@work.example", "cal-1", "#e74856", null]
    ]);
  });

  await context.test("the picker offers CalDAV and calendar feeds, each named as not allowed until an owner allows it", async () => {
    const allow = "the home's owners and admins allow connected accounts in the app's Logic tab";
    assert.deepEqual(listed.problems, [
      { provider: "CalDAV", problem: `this app may not use caldav: ${allow}`, notAllowed: true },
      { provider: "Calendar feed", problem: `this app may not use ics-feed: ${allow}`, notAllowed: true }
    ]);
  });

  // Linking one makes the home's calendar, opens the app's webhook for Google's notices and reads the events in.
  const linked = await press("link_one", { provider: "Google", account: "pat@example.com", id: "family@group", name: "Family", colour: "#9fe1e7" });
  const [calendar] = (await read("calendars")).map((record) => ({ id: String(record.id), ...byKey("calendars", record) }));
  await context.test("linking a calendar makes the home's calendar and reads its events in", async () => {
    assert.deepEqual([linked.done, linked.total], [true, 2]);
    assert.deepEqual([calendar.name, calendar.provider, calendar.account, calendar.external_id, calendar.colour, calendar.cursor, String(calendar.linked_by.id)], ["Family", "Google", "pat@example.com", "family@group", "#9fe1e7", "t1", String(userId)]);
    assert.deepEqual((await read("events")).map((record) => byKey("events", record).title).sort(), ["Fair", "Swim"]);
  });

  const watch = google.asked.find((request) => request.action === "calendar_info.watch");
  await context.test("a linked calendar's notices come to the platform's address for it, and it is on the layers' schedule", async () => {
    // The platform's address for this calendar's notices (D-254), not an app's; the calendar is on the layers' schedule.
    assert.equal(watch.input.address.split(".").slice(0, -1).join("."), `https://copy.test/api/hooks/layers/${home.workspaceId}.${calendar.id}`);
    assert.equal(await knex("app_webhooks").where({ app_id: app.id }).count("* as n").then(([row]) => Number(row.n)), 0);
    assert.deepEqual(await knex("layer_links").where({ workspace_id: home.workspaceId }).select("kind", "record_id", "linked_by_user_id").then((rows) => rows.map((row) => [row.kind, row.record_id, String(row.linked_by_user_id)])), [
      ["calendars", calendar.id, String(userId)]
    ]);
  });

  await context.test("a linked calendar's token is the one the server sealed, which no record keeps, and the picker shows it linked", async () => {
    assert.equal(watch.input.channelToken, webhooks.seal(`calendar ${calendar.id}`), "the token the server sealed for the calendar, which no record keeps");
    assert.ok(!JSON.stringify(await read("calendars")).includes(watch.input.channelToken));
    assert.equal((await press("pick")).calendars[0].linked, calendar.id, "the picker shows it linked");
  });

  // A notice with the sealed token syncs the calendar; one with a guessed token changes nothing.
  google.setEvents([{ ...EVENTS[0], etag: "2", title: "Swim at 4" }]);
  const notice = (token) => ({ body: "", headers: JSON.stringify({ "x-goog-channel-id": watch.input.channelId, "x-goog-channel-token": token, "x-goog-resource-state": "exists" }) });
  const watches = createWatches({ resources, repository, systemContext, registry, gate, apps, records: { directory: { seats: async () => [] } } });
  const titles = async () => (await read("events")).map((record) => byKey("events", record).title).sort();
  /** The notices job's runs, as `[ok, error]`, newest last. */
  const noticeRuns = async () => (await knex("app_script_runs").whereIn("script_id", knex("app_scripts").select("id").where({ app_id: app.id, key: "take_notices" })).orderBy("id").select("ok", "error"))
    .map((run) => [run.ok, run.error ?? null]);
  /** The calendar changes asked of the providers so far. */
  const changesAsked = () => google.asked.filter((request) => request.action === "calendar_info.changes").length;
  await context.test("a notice with a guessed token syncs nothing", async () => {
    const [before, asked, ran] = [await titles(), changesAsked(), (await noticeRuns()).length];
    await gate.create(ctx, "calendar_notices", notice("guessed"));
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges, max: 1 });
    assert.deepEqual((await noticeRuns()).slice(ran), [[true, null]], "the job took the notice");
    assert.equal(changesAsked(), asked, "no provider was asked for the calendar's changes");
    assert.deepEqual(await titles(), before, "a guessed token syncs nothing");
  });

  await context.test("a notice with the sealed token syncs the calendar", async () => {
    const ran = (await noticeRuns()).length;
    await gate.create(ctx, "calendar_notices", notice(watch.input.channelToken));
    await earlierTransactionsEnded(knex);
    await scripts.runDue({ matchChanges: watches.matchChanges, max: 1 });
    assert.deepEqual((await noticeRuns()).slice(ran), [[true, null]]);
    assert.deepEqual(await titles(), ["Fair", "Swim at 4"], "the sealed token's notice synced it");
  });

  await press("link_one", { provider: "Outlook", account: "pat@work.example", id: "cal-1", name: "Work" });
  const outlook = google.asked.findLast((request) => request.app === "outlook" && request.action === "calendar_info.watch").input.address;
  await context.test("an Outlook calendar's notices come to its own sealed address, and a forged one or another home's is no address", async () => {
    const tokenOf = (address) => address.split("/api/hooks/layers/")[1];
    assert.deepEqual(schedule.addressed(tokenOf(outlook)), { workspaceId: home.workspaceId, calendarId: tokenOf(outlook).split(".")[1] });
    assert.equal(schedule.addressed(`${tokenOf(outlook)}x`), null, "a forged seal");
    assert.equal(schedule.addressed(tokenOf(outlook).replace(/^\d+/u, "999999")), null, "another home's");
  });

  // The ready-made Calendars part asks the same layer as the member using the app, only where its screen has the part.
  const first = "calendars";
  const definition = { home: first, screens: { [first]: { title: "Calendars", content: [{ type: "text", value: "Pick the calendars to bring in." }, { type: "calendars", title: "Your calendars" }] } } };
  const path = "content/1";
  assert.deepEqual((await apps.saveDraft(owner, "calendar", definition, "The calendars part", options)).errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "calendar", {}, options);
  const part = createLayerParts({ apps, scripts });
  const ask = (op, extra = {}) => part.ask(options, "calendars", { slug: "calendar", screen: first, path, op, ...extra });
  const shown = await ask("available");
  const work = (await read("calendars")).map((record) => ({ id: String(record.id), ...byKey("calendars", record) })).find((entry) => entry.name === "Work").id;
  await context.test("the Calendars part lists the calendars the layer has for the member using the app", async () => {
    assert.deepEqual(shown.calendars.map((entry) => [entry.provider, entry.id, entry.linked, entry.status?.live ?? null]), [
      ["Google", "family@group", calendar.id, true],
      ["Outlook", "cal-1", work, true]
    ]);
  });

  await context.test("the Calendars part unlinks a calendar, and the picker offers it to link again", async () => {
    assert.deepEqual(await ask("unlink", { input: { id: work } }), true);
    assert.equal((await ask("available")).calendars[1].linked, null, "unlinked, the picker offers it to link again");
    assert.equal(byKey("calendars", (await read("calendars")).find((record) => String(record.id) === work)).provider, "This app");
  });

  await context.test("a script choosing an unlinked calendar for new events hears why in the layer's words", async () => {
    await assert.rejects(press("new_events", { id: work }), {
      statusCode: 422,
      code: "apps_script_failed",
      message: "Something went wrong in “Chooses the calendar new events go to.”: That calendar isn't linked any more, so new events can't go to it."
    });
  });

  await context.test("the Calendars part answers only where the screen has it", async () => {
    await assert.rejects(ask("available", { path: "content/0" }), { statusCode: 404, message: "This screen no longer has these calendars: open the app again to see it as it is now.", code: "apps_calendars_not_found" }, "only where the screen has the part");
  });

  await context.test("the Calendars part refuses an ask it doesn't make", async () => {
    await assert.rejects(ask("delete"), { statusCode: 400, message: "A calendars part lists, links, unlinks or syncs calendars.", code: "apps_calendars_ask" });
  });
});
