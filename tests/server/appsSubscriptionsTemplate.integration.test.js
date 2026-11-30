import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Subscriptions becomes Bills and subscriptions, with Household bills merged in: an app made from the old template (one
// table of subscriptions, its rows in plain tables) takes the new version with Has updates and keeps every subscription
// exactly as it was, each in its place: the active ones soonest renewal first, the cancelled ones apart, those renewing
// in the next fortnight beside the bills; and it gains the bills, due ones grouped by when.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/subscriptionsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Subscriptions takes Bills and subscriptions and keeps every subscription where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "subs-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "subscriptions");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "subscriptions");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const gym = await gate.create(ctx, "subscriptions", { name: "Gym", cost: 3500, every: "Month", renews: day(4), category: "Fitness", active: true });
  await gate.create(ctx, "subscriptions", { name: "Photo storage", cost: 2999, every: "Year", renews: day(120), category: "Cloud storage", active: true });
  await gate.create(ctx, "subscriptions", { name: "Old news", cost: 900, every: "Month", renews: day(-40), category: "News", active: false });
  const before = (await gate.read(ctx, "subscriptions")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "subscriptions")).records, before, "every subscription exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.name);
  // Subscriptions: the active ones, soonest renewal first; the cancelled one apart; the one renewing in four days beside
  // the bills.
  assert.deepEqual(await shown("subscriptions", "subscriptions_shown"), ["Gym", "Photo storage"]);
  assert.deepEqual(await shown("subscriptions", "subscriptions_shown_2"), ["Old news"]);
  assert.deepEqual(await shown("bills", "subscriptions_shown"), ["Gym"]);
  // Its page, as it was.
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "subscription", query: "subscriptions_record", params: { id: String(gym.id) } })).record;
  assert.deepEqual([page.name, page.cost, page.every, page.category], ["Gym", 3500, "Month", "Fitness"]);
  // Bills, new to the app: a late one first, a paid one-off left out.
  await gate.create(ctx, "bills", { name: "Rent", amount: 145000, every: "Month", next_due: day(-2) });
  await gate.create(ctx, "bills", { name: "Water", amount: 9600, every: "Quarter", next_due: day(20) });
  await gate.create(ctx, "bills", { name: "Boiler repair", amount: 18000, every: "Once", next_due: day(-10), paid_last: day(-9) });
  assert.deepEqual(await shown("bills", "bills_shown"), ["Rent", "Water"]);
});
