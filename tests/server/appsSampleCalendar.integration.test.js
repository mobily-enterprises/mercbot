import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, botDirectoryOf } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createStarterApps } from "../../packages/apps/src/server/starterApps.js";

// Calendar, the sample app every home has (D-277): a home that got its starter apps before Calendar was one of them
// gets it, live, at its next open, once; never a second one beside its own Calendar, and never again once it's removed.
// Adding it failing never stops the home opening, and it's tried again at the next open. (A new home's, with Planner,
// on two servers at once: appsSampleCalendarServers.integration.test.js.)

// When the home got Contacts and To-dos, before Calendar was a starter app.
const STARTERS_AT = "2026-11-25T09:00:00.000Z";
// When it's opened now: the clock its starter apps' claims and markers are stamped by.
const OPENED_AT = "2026-12-12T10:00:00.000Z";

/**
 * A home that got its starter apps before Calendar (its settings say so, and it has none of them now), with the apps'
 * removal on stand-in chats, and its starter apps built as the server builds them, unless `installTemplate` stands in.
 */
async function homeBeforeCalendar(context, { installTemplate = null } = {}) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const records = { ...botDirectoryOf(knex), chats: { ...membersOn(knex), putAwayAppChats: async () => {}, bringBackAppChats: async () => {} } };
  const home = await appsHome(cleanup, { slug: "apps-sample-calendar", knex, records });
  await knex("app_settings").insert({ workspace_id: home.workspaceId, starter_apps_at: STARTERS_AT });
  const { handles, apps: capability } = home;
  const starter = createStarterApps({
    appSettings: handles.appSettings,
    appRows: handles.apps,
    installTemplate: installTemplate ?? capability.installTemplate,
    apps: capability.apps,
    ensureTable: async () => {},
    now: () => new Date(OPENED_AT)
  });
  const actor = { type: "person", id: home.userId, name: "Pat" };
  const names = async () => (await capability.apps.list({}, home.options)).apps.map((app) => app.name).sort();
  const settings = () => knex("app_settings").where({ workspace_id: home.workspaceId }).first("starter_apps_at", "sample_calendar_at");
  return { knex, home, starter, actor, names, settings };
}

test("a home that got its starter apps before Calendar gets it, live, at its next open, once however many pages ask", async (context) => {
  const { knex, home, starter, names, settings } = await homeBeforeCalendar(context);
  await Promise.all([starter.ensure(home.options), starter.ensure(home.options)]);
  assert.deepEqual(await names(), ["Calendar"]);
  const live = await home.apps.apps.get("calendar", {}, home.options);
  assert.deepEqual([live.definition !== null, live.version?.number, live.version?.draft], [true, 1, false]);
  assert.deepEqual(await knex("apps").where({ workspace_id: home.workspaceId }).pluck("template_key"), ["calendar"]);
  assert.equal((await settings()).starter_apps_at.toISOString(), STARTERS_AT, "its starter apps aren't added again");
  assert.equal(await queriesDuring(knex, () => starter.ensure(home.options)), 1, "a home that has it pays one read");
});

test("a home with its own app named Calendar gets no second one, and pays one read after", async (context) => {
  const { knex, home, starter, actor, names, settings } = await homeBeforeCalendar(context);
  await home.apps.apps.createApp(actor, { name: " calendar " }, home.options);
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["calendar"]);
  assert.equal((await settings()).sample_calendar_at.toISOString(), OPENED_AT, "it's never tried again");
  assert.equal(await queriesDuring(knex, () => starter.ensure(home.options)), 1);
});

test("a home with an app from the Calendar template under another name gets no second one, and pays one read after", async (context) => {
  const { knex, home, starter, actor, names, settings } = await homeBeforeCalendar(context);
  const { app } = await home.apps.installTemplate(home.ctx(actor), "calendar");
  await knex("apps").where({ id: app.id }).update({ name: "Our dates" });
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["Our dates"]);
  assert.equal((await settings()).sample_calendar_at.toISOString(), OPENED_AT, "it's never tried again");
  assert.equal(await queriesDuring(knex, () => starter.ensure(home.options)), 1);
});

test("a home that removed its Calendar before Calendar was a starter app never gets it back", async (context) => {
  const { knex, home, starter, actor, names } = await homeBeforeCalendar(context);
  const { app } = await home.apps.installTemplate(home.ctx(actor), "calendar");
  await home.apps.appRemoval.remove({ actor, canManage: true }, app.slug, home.options);
  await starter.ensure(home.options);
  assert.deepEqual(await names(), []);
  assert.deepEqual((await home.apps.appRemoval.removed(home.options)).map((removed) => removed.title), ["Calendar"]);
  assert.equal((await knex("apps").where({ workspace_id: home.workspaceId }).count({ n: "*" }).first()).n, "1");
});

test("a home that removed its own app named Calendar never gets the sample one", async (context) => {
  const { home, starter, actor, names } = await homeBeforeCalendar(context);
  await home.apps.apps.createApp(actor, { name: "Calendar" }, home.options);
  await home.apps.appRemoval.remove({ actor, canManage: true }, "calendar", home.options);
  await starter.ensure(home.options);
  assert.deepEqual(await names(), []);
});

test("a home that removes Calendar after it was added never gets it back at its next opens", async (context) => {
  const { knex, home, starter, actor, names } = await homeBeforeCalendar(context);
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["Calendar"]);
  await home.apps.appRemoval.remove({ actor, canManage: true }, "calendar", home.options);
  await starter.ensure(home.options);
  await starter.ensure(home.options);
  assert.deepEqual(await names(), []);
  assert.equal((await knex("apps").where({ workspace_id: home.workspaceId }).count({ n: "*" }).first()).n, "1");
});

test("Calendar failing to be added never stops the home opening: it's said in the log and added at its next open", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  let broken = true;
  let made = null;
  const { home, starter, names, settings } = await homeBeforeCalendar(context, {
    installTemplate: async (ctx, key) => {
      if (broken) throw new Error("The catalog is down.");
      return made(ctx, key);
    }
  });
  made = home.apps.installTemplate;
  assert.equal(await starter.ensure(home.options), null);
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments), [
    ["Adding a home's Calendar failed; it's tried again at its next open: The catalog is down."]
  ]);
  assert.deepEqual(await names(), []);
  assert.equal((await settings()).sample_calendar_at, null);
  broken = false;
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["Calendar"]);
});

test("a new home whose Calendar fails keeps Contacts and To-dos, and gets Calendar alone at its next open", async (context) => {
  context.mock.method(console, "warn", () => {});
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-sample-calendar-new", knex });
  let broken = true;
  const starter = createStarterApps({
    appSettings: home.handles.appSettings,
    appRows: home.handles.apps,
    installTemplate: async (ctx, key) => {
      if (broken && key === "calendar") throw new Error("The catalog is down.");
      return home.apps.installTemplate(ctx, key);
    },
    apps: home.apps.apps,
    ensureTable: async () => {}
  });
  const names = async () => (await home.apps.apps.list({}, home.options)).apps.map((app) => app.name).sort();
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["Contacts", "To-dos"]);
  broken = false;
  await starter.ensure(home.options);
  assert.deepEqual(await names(), ["Calendar", "Contacts", "To-dos"]);
});
