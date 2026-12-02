import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Home maintenance, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every job exactly as it was, soonest due first.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/homeMaintenanceTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old home maintenance takes the new template and keeps every record where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "home-maintenance-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "home_maintenance");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "home_maintenance");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "home_jobs", { task: "Boiler", area: "Heating", every_months: 12, next_due: day(30) });
  await gate.create(ctx, "home_jobs", { task: "Alarms", area: "Safety", every_months: 1, next_due: day(-2) });
  const read = async () => Object.fromEntries(await Promise.all(["home_jobs"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each job exactly as it was, with the dates a tick keeps for its Undo new and empty.
  const jobs = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "home_jobs");
  const kept = Object.fromEntries(["done_before", "due_before"].map((key) => [jobs.fields.find((field) => field.key === key).id, null]));
  assert.deepEqual(await read(), { home_jobs: before.home_jobs.map((record) => ({ ...record, ...kept })) }, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("jobs", "home_jobs_shown", "task"), ["Alarms", "Boiler"]);
});
