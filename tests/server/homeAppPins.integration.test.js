import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { membersOn } from "../support/appsFeatures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { within } from "../support/within.mjs";

// The home's apps for everyone in it (D-35, amended 2026-12-07). The pins are the home's, one list the same for every
// person in it, which only those who may install apps (owners and admins) change; a member's install and pinning are
// refused. Every change to the home's apps or pins is one notice for the home ("home-apps", keyed by the home), which
// every open page in the home hears on its bot events and reads the apps again. The migration that made the pins the
// home's put every member's pins together, losing none. The routes are the apps feature's own, on this file's test
// database, with real notices.

const require = createRequire(import.meta.url);
const migration = require("../../migrations/20270122130000_home_app_pins.cjs");
const OWNER = ["workspace.settings.update"];
const SCREENS = { home: "main", screens: { main: { content: [{ type: "text", value: "Hello" }] } } };

/** `promise`, failing the test as `what` never happening past a bound that only catches a hang. */
async function hangCapped(promise, what) {
  const late = Symbol("late");
  if ((await within(promise, 10_000, late)) === late) throw new Error(`never: ${what}`);
}

/**
 * Resolves once `notices`' listening connection hears what it publishes: it connects in the background, and a notice
 * sent before it listens is lost, so the probe is sent again each time it goes unheard for a moment.
 */
async function listening(notices) {
  let heard;
  const probe = new Promise((resolve) => (heard = resolve));
  const stop = notices.subscribe("home-apps", "ready", () => heard(true));
  try {
    for (let tries = 0; tries < 50; tries += 1) {
      await notices.publish("home-apps", "ready", {});
      if (await within(probe, 200, false)) return;
    }
    throw new Error("never: the listening connection hearing");
  } finally {
    stop();
  }
}

/**
 * The bots' records as a home without bots has them (appsFeatures.mjs' default), whose app chats a removed app puts
 * away and brings back: none here.
 */
const recordsOn = (knex) => ({
  directory: {
    listHomeBots: async () => [],
    homeBotFaces: async () => [],
    liveMainBot: async () => null,
    findBot: async () => null,
    ensureMainBot: async () => ({ id: "0", name: "Mercbot", color: "#1C1C1C", made: false })
  },
  rules: { chatBotRule: ({ caller }) => caller.kind !== "anonymous", personalRule: ({ caller }) => caller.kind !== "anonymous" },
  chats: { ...membersOn(knex), putAwayAppChats: async () => {}, bringBackAppChats: async () => {} }
});

/** A home with Ada (its owner) and Ben (a member), each with their browser on the apps routes. */
async function homeOfTwo(context, slug) {
  const knex = await connectTestDatabase();
  const home = await appsHome(context, { slug, knex, records: recordsOn(knex) });
  // After the home's own cleanup, which uses it.
  context.after(() => knex.destroy());
  const [ada, ben] = (await home.knex("users").orderBy("id").limit(2)).map((user) => String(user.id));
  assert.ok(ben, "the test database needs two people");
  const as = (userId, permissions, role) => home.browser({ member: { userId, workspace: home.workspace, role, permissions } });
  return { home, ada, ben, owner: as(ada, OWNER, "owner"), member: as(ben, [], "member"), path: (rest) => `/api/w/${home.workspace.slug}${rest}` };
}

/** Three published apps of the home, by name: Budget, Notes and Trips. */
async function threeApps(home) {
  const actor = { type: "person", id: home.userId, name: "Ada" };
  const made = {};
  for (const name of ["Budget", "Notes", "Trips"]) {
    made[name] = await home.apps.apps.createApp(actor, { name }, home.options);
    assert.deepEqual((await home.apps.apps.saveDraft(actor, made[name].slug, SCREENS, "First", home.options)).errors, []);
    await home.apps.apps.publish(actor, made[name].slug, {}, home.options);
  }
  return made;
}

test("the home's pins are one list, the same for the owner who pinned them and a member", async (context) => {
  const { home, owner, member, path } = await homeOfTwo(context, "pins-same");
  const { Budget, Trips } = await threeApps(home);
  const pinned = await owner("PUT", path("/apps/pins"), { appIds: [Trips.id, Budget.id] });
  assert.deepEqual([pinned.status, pinned.body], [200, { pins: [Trips.id, Budget.id] }]);
  assert.deepEqual((await owner("GET", path("/apps"))).body.pins, [Trips.id, Budget.id]);
  assert.deepEqual((await member("GET", path("/apps"))).body.pins, [Trips.id, Budget.id]);
});

test("a member's pinning is refused with apps_pins_forbidden, and the home's pins stay as they were", async (context) => {
  const { home, owner, member, path } = await homeOfTwo(context, "pins-member");
  const { Budget, Notes } = await threeApps(home);
  await owner("PUT", path("/apps/pins"), { appIds: [Budget.id] });
  const refused = await member("PUT", path("/apps/pins"), { appIds: [Notes.id] });
  assert.deepEqual([refused.status, refused.body.code, refused.body.error], [403, "apps_pins_forbidden", "Only the home's owners and admins can pin apps to the sidebar."]);
  assert.deepEqual((await member("GET", path("/apps"))).body.pins, [Budget.id]);
});

test("a member may not install apps: the home's list says so, and their install is refused before anything is made", async (context) => {
  const { owner, member, path } = await homeOfTwo(context, "pins-install");
  assert.equal((await owner("GET", path("/apps"))).body.canManage, true);
  const listed = await member("GET", path("/apps"));
  assert.equal(listed.body.canManage, false);
  const refused = await member("POST", path("/apps-templates/todos/install"), { sample: false });
  assert.deepEqual([refused.status, refused.body.code], [403, "apps_template_install_forbidden"]);
  assert.deepEqual((await member("GET", path("/apps"))).body.apps.map((app) => app.name), listed.body.apps.map((app) => app.name));
});

test("each change to the home's apps and pins is one notice for the home, naming the app and its live version", async (context) => {
  const { home, owner, path } = await homeOfTwo(context, "pins-news");
  const heard = [];
  // Told of each notice the home hears, as it arrives.
  let onHeard = () => {};
  home.notices.subscribe("home-apps", home.workspaceId, (event) => {
    heard.push(event);
    onHeard();
  });
  await listening(home.notices);
  const actor = { type: "person", id: home.userId, name: "Ada" };
  const { apps, appRemoval: removal } = home.apps;
  /** Runs `change` and answers the notices the home heard for it. */
  const told = async (change) => {
    const before = heard.length;
    const arrived = new Promise((resolve) => {
      onHeard = () => heard.length > before && resolve();
    });
    await change();
    // A notice the change didn't send would come after the one this waits for: the next step's would show it.
    await hangCapped(arrived, "the home's notice");
    return heard.slice(before);
  };
  const news = (slug, liveVersionId) => [{ type: "apps", slug, liveVersionId }];
  let made = null;
  assert.deepEqual(await told(async () => (made = await apps.createApp(actor, { name: "Notes" }, home.options))), news("notes", null), "made");
  await apps.saveDraft(actor, "notes", SCREENS, "First", home.options);
  let first = null;
  assert.deepEqual(await told(async () => (first = await apps.publish(actor, "notes", {}, home.options))), news("notes", first.versionId), "published");
  assert.deepEqual(await told(() => owner("PUT", path("/apps/notes/name"), { name: "Our notes" })), news("notes", first.versionId), "renamed");
  assert.deepEqual(await told(() => home.apps.icons.set(actor, "notes", { icon: "school" }, home.options)), news("notes", first.versionId), "a new picture");
  let restored = null;
  assert.deepEqual(await told(async () => (restored = await apps.restore(actor, "notes", first.versionId, {}, home.options))), news("notes", restored.versionId), "restored");
  assert.deepEqual(await told(() => owner("PUT", path("/apps/pins"), { appIds: [made.id] })), news(null, null), "pinned");
  assert.deepEqual(await told(() => removal.remove({ actor, canManage: true }, "notes", home.options)), news("notes", null), "removed");
  assert.deepEqual(await told(() => removal.bringBack({ actor, canManage: true }, "notes", home.options)), news("notes", restored.versionId), "brought back");
  assert.equal(heard.length, 8, "one notice a change");
});

test("the migration puts every member's pins together, each app once in the order it was first pinned, and a second run changes nothing", async (context) => {
  const { home, ada, ben } = await homeOfTwo(context, "pins-merge");
  const { Budget, Notes, Trips } = await threeApps(home);
  const { knex, workspaceId } = home;
  // Ben pinned Trips first; then Ada Notes and Budget; then Ben Budget and Notes too. Notes is removed since: its pin stays.
  const pins = [[ben, Trips, 0], [ada, Notes, 0], [ada, Budget, 1], [ben, Budget, 1], [ben, Notes, 2]];
  for (const [userId, app, position] of pins) {
    await knex("app_pins").insert({ workspace_id: workspaceId, user_id: userId, app_id: app.id, position });
  }
  await knex("apps").where({ id: Notes.id }).update({ retired_at: new Date() });
  await knex("home_app_pins").where({ workspace_id: workspaceId }).del();
  const homePins = () => knex("home_app_pins").where({ workspace_id: workspaceId }).orderBy("position").select("id", "app_id", "position");

  await migration.up(knex);
  const merged = await homePins();
  assert.deepEqual(merged.map((pin) => [pin.app_id, pin.position]), [[Trips.id, 0], [Notes.id, 1], [Budget.id, 2]]);
  await migration.up(knex);
  assert.deepEqual(await homePins(), merged);
  assert.equal(await knex("app_pins").where({ workspace_id: workspaceId }).count("* as n").first().then((row) => Number(row.n)), 5, "app_pins stays as it was");
});
