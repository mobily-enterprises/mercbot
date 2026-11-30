import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Meal planner, remade on the ready-made pieces: an app made from the old template (a week calendar and a table of every
// meal) takes the new version with Has updates and keeps every meal and what's on the shopping list exactly as they
// were, each in its place: this week's meals by day, every meal on the calendar, and a meal's page with what it needs.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/mealPlannerTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Meal planner takes the new one and keeps every meal and what it needs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "meals-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "meal_planner");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "meal_planner");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const tacos = await gate.create(ctx, "meals", { dish: "Chicken tacos", day: day(1), meal: "Dinner", cook: "Mum", recipe: "https://example.com/tacos" });
  await gate.create(ctx, "meals", { dish: "Porridge", day: day(0), meal: "Breakfast" });
  await gate.create(ctx, "meals", { dish: "Old roast", day: day(-20), meal: "Dinner" });
  const shells = await gate.create(ctx, "shopping_items", { name: "Taco shells", section: "Pantry", usual_amount: 1 });
  await gate.create(ctx, "shopping_wants", { name: "Taco shells", item: shells.id, section: "Pantry", added: day(-1), amount: 1, unit: "pack", meal: tacos.id, done: false, removed: false });
  const read = async () => ({ meals: (await gate.read(ctx, "meals")).records, wants: (await gate.read(ctx, "shopping_wants")).records });
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every meal and want exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.dish ?? row.name);
  assert.deepEqual(await shown("week", "meals_shown"), ["Porridge", "Chicken tacos"]);
  assert.deepEqual((await shown("calendar", "meals_shown")).sort(), ["Chicken tacos", "Old roast", "Porridge"]);
  assert.deepEqual(await shown("meal", "needs", { id: String(tacos.id) }), ["Taco shells"]);
  assert.deepEqual(await shown("shopping", "toGet"), ["Taco shells"]);
});
