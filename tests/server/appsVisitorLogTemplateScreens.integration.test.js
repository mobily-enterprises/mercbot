import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../packages/apps/src/server/visitorAccess.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { addMember } from "../support/homeMembers.mjs";
import { asOwner } from "../support/templateTests.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Visitor sign-in on a fresh install: a visitor signing in tells the home's owners and admins who is at reception, and
// reception marks a visitor left, and back, with a tick on Here now.
const NOON = Date.parse("2026-06-08T12:00:00.000Z");

// The description promises it: "the home's owners and admins are told", once an owner or admin switches the app's
// notices on (D-137). Who manages the home is Mercbot's own rule (the bots' records, on the test database); only the
// notice itself, said in each person's chat with the home's bot, is a stand-in.
test("a visitor signing in tells the home's owners and admins who they're there to see, and no other member", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const records = await startBotRecords(knex, cleanup);
  const notices = [];
  const connected = {
    ...NO_CONNECTED_APPS,
    members: (call) => records.chats.everyoneIn(call),
    managers: (call) => records.chats.managersIn(call),
    notifyMembers: async (_call, notice) => notices.push(notice)
  };
  const home = await appsHome(cleanup, { slug: "visitors-tell", knex, records, extras: { inputs: { "mercbot.app-connected": connected } } });
  const ctx = await asOwner(home);
  const admin = await addMember(home, cleanup, "Ada", "admin");
  await addMember(home, cleanup, "Max");
  const { apps, registry, runtime, scripts } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "visitor_log");
  assert.deepEqual(errors, []);
  await apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  await scripts.sending.choose(ctx.actor, await apps.find(app.slug, home.options), { notify: true }, home.options);
  const { definition } = await apps.get(app.slug, {}, home.options);
  const visitor = { signedIn: false, email: "" };
  const visitorCtx = { options: home.job, actor: { type: "visitor", id: null, name: "Visitor sign-in (public page)" }, visitor, access: compile(definition, await registry.loadTables(home.options), visitor) };

  await runtime.action(visitorCtx, { slug: app.slug, version: "live", screen: "sign_in", path: "content/1/buttons/0/do", values: { name: "Dan", visiting: "Ana", purpose: "Meeting" } });
  assert.deepEqual(notices.map((notice) => [[...notice.userIds].sort(), notice.text]), [[[home.userId, admin].sort(), "From Visitor sign-in: Dan is at reception to see Ana."]]);
});

/** Visitor sign-in at noon on 8 June, with Dan here since 9:15: the visit, and a press on the live app with its row. */
async function danHere(context, slug) {
  context.mock.timers.enable({ apis: ["Date"], now: NOON });
  const app = await freshTemplateApp(context, "visitor_log", slug);
  const dan = await app.gate.create(app.ctx, "office_visits", { name: "Dan", visiting: "Ana", arrived: "2026-06-08T09:15:00.000Z", status: "Here" });
  const tick = (path) => app.runtime.action(app.ctx, { slug: app.app.slug, version: "live", screen: "here", path, row: String(dan.id), values: {} });
  const visit = async () => {
    const { record } = await app.query("visit", "office_visits_record", { id: String(dan.id) });
    return [record.status, record.left_at ? new Date(record.left_at).toISOString() : null];
  };
  return { ...app, tick, visit };
}

test("ticking a visitor on Here now marks them left, at the moment of the tick", async (context) => {
  const { tick, visit, shown } = await danHere(context, "visitors-tick");
  const { effects } = await tick("content/0/tabs/0/content/0/leading/checkbox/do");
  assert.deepEqual(await visit(), ["Left", "2026-06-08T12:00:00.000Z"]);
  assert.deepEqual(effects.filter((effect) => effect.notify).map((effect) => effect.notify), ["Dan has left"]);
  assert.deepEqual(await shown("here", "office_visits_shown", "name"), []);
});

test("undoing the tick puts the visitor back here, with no leaving time", async (context) => {
  const { tick, visit, shown } = await danHere(context, "visitors-untick");
  await tick("content/0/tabs/0/content/0/leading/checkbox/do");
  await tick("content/0/tabs/0/content/0/leading/checkbox/undo");
  assert.deepEqual(await visit(), ["Here", null]);
  assert.deepEqual(await shown("here", "office_visits_shown", "name"), ["Dan"]);
});

test("Mark as left on a visit's page marks them left, at the moment it's pressed", async (context) => {
  const { app, ctx, runtime, visit, home } = await danHere(context, "visitors-mark-left");
  const [{ id }] = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "here", query: "office_visits_shown" })).records;
  const { effects } = await runtime.action(ctx, { slug: app.slug, version: "live", screen: "visit", path: "content/4/content/0/do", params: { id: String(id) }, values: {} });
  assert.deepEqual(await visit(), ["Left", "2026-06-08T12:00:00.000Z"]);
  assert.deepEqual(effects.filter((effect) => effect.notify).map((effect) => effect.notify), ["Dan has left."]);
});
