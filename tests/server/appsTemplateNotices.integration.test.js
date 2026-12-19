import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";

// A ready-made app's notices at install (D-309), on the test database: Shopping, whose morning and Monday jobs notify the
// home's owners and admins, installed by an owner or admin (Get BotApps' install, `allowNotices`) has its notices on as
// the Logic tab's switch sets them (email off, the daily limit 50), audited as that switch is, so its morning job's
// notice goes; installed for someone who may not switch sending on (the Builder's install, any member's), its notices
// stay off until an owner or admin switches them on. Which templates qualify is appsTemplateNotices.test.js's. The
// bots' part (members, owners and their notices) is a stand-in.

const DAY = 86_400_000;
const TODAY = new Date().toISOString().slice(0, 10);
const daysAgo = (days) => new Date(Date.parse(`${TODAY}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);

/** A home whose bots' part answers its members and owners and keeps the notices sent, as Pat, its owner. */
async function shoppingHome(context, slug) {
  // Today stands still at noon: the job's today() and the purchase's days are counted from it.
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse(`${TODAY}T12:00:00Z`) });
  const cleanup = cleanupStack(context);
  const notices = [];
  let userId = null;
  const connected = {
    ...NO_CONNECTED_APPS,
    members: async () => [userId],
    managers: async () => [userId],
    notifyMembers: async (_call, notice) => notices.push(notice)
  };
  const home = await appsHome(cleanup, { slug, extras: { inputs: { "mercbot.app-connected": connected } } });
  userId = home.userId;
  const actor = { type: "person", id: home.userId, name: "Pat" };
  return { home, actor, ctx: home.ctx(actor), notices };
}

const sendingOf = async (home, app) => (await home.knex("apps").where({ id: app.id }).first("sending")).sending;

test("Shopping installed by an owner or admin has its notices on, as the Logic tab switches them on, audited", async (context) => {
  const { home, ctx } = await shoppingHome(context, "apps-notices-on");
  const installed = await home.apps.installTemplate(ctx, "shopping_list", { allowNotices: true });
  assert.deepEqual([installed.errors, installed.noticesOn], [[], true]);
  assert.deepEqual(await sendingOf(home, installed.app), { notify: true, email: false, account: null, daily: 50 });
  const audited = await home.knex("audit_events").where({ workspace_id: home.workspaceId }).whereRaw("(changes ->> 'sending') IS NOT NULL").select("actor", "via", "action", "changes");
  assert.deepEqual(audited, [{
    actor: ctx.actor,
    via: { kind: "app", appId: String(installed.app.id) },
    action: "app",
    changes: { sending: { name: "Shopping", notify: true, email: false, account: null, daily: 50 } }
  }]);
});

test("Shopping installed by an owner or admin sends its morning notice to the home's owners and admins", async (context) => {
  const { home, actor, ctx, notices } = await shoppingHome(context, "apps-notices-sent");
  const { knex, options, workspaceId } = home;
  const { app, errors } = await home.apps.installTemplate(ctx, "shopping_list", { allowNotices: true });
  assert.deepEqual(errors, []);
  const milk = await home.apps.gate.create(ctx, "shopping_items", { name: "Milk", open_days: 3 });
  await home.apps.gate.create(ctx, "shopping_purchases", { item: milk.id, amount: 1, bought_on: daysAgo(6), opened_on: daysAgo(5), used_up: false });
  await earlierTransactionsEnded(knex);
  await home.apps.apps.publish(actor, app.slug, {}, options);
  // Due on the database's clock, which the due jobs' claim reads (now()), not the test's noon: before noon it is ahead.
  await knex("app_scripts").where({ workspace_id: workspaceId, key: "due_first_daily", draft: false }).update({ next_run_at: knex.raw("now() - interval '1 second'") });
  await home.apps.scripts.runDue({ matchChanges: async () => [] });
  assert.deepEqual(notices, [{ userIds: [home.userId], text: "From Shopping: Use first: Milk 2 days past" }]);
});

test("Shopping installed for someone who may not switch sending on keeps its notices off", async (context) => {
  const { home, ctx } = await shoppingHome(context, "apps-notices-off");
  const installed = await home.apps.installTemplate(ctx, "shopping_list", {});
  assert.deepEqual([installed.errors, installed.noticesOn], [[], false]);
  assert.equal(await sendingOf(home, installed.app), null);
});
