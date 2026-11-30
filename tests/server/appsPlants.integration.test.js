import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Plant care, remade from the cheap-model Builder's Green Thumb (the plan's item 33): an app made from the old template
// (a table of plants, its next watering set by a Watered button) takes the new version with Has updates, and keeps its
// plants as they were, each in the right list by the day it's next due.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/plantsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Plant care takes the new one and keeps its plants, each in its list by when it's due", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "plants-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  // Installed while the template was the old one, then published, with a plant on it.
  const index = TEMPLATES.findIndex((template) => template.key === "plants");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "plants");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
  const monty = await home.apps.gate.create(ctx, "plants", { name: "Monty", water_every_days: 7, last_watered: day(-9), next_water: day(-2) });
  await home.apps.gate.create(ctx, "plants", { name: "Basil", water_every_days: 7, last_watered: day(0), next_water: day(7) });
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const shown = async (query) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "plants", query })).records.map((row) => row.name);
  assert.deepEqual(await shown("plants_shown"), ["Monty"], "the overdue plant needs water");
  assert.deepEqual(await shown("plants_shown_2"), ["Basil"], "the one watered today is coming up");
  // Its page: as it was, and overdue.
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "plant", query: "plants_record", params: { id: String(monty.id) } })).record;
  assert.deepEqual([page.name, page.last_watered, page.next_water, page.water_words, page.overdue], ["Monty", day(-9), day(-2), "Overdue by 2 days", true]);
});
