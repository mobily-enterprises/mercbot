import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Projects, remade on the ready-made pieces: an app made from the old template takes the new version with Has updates
// and keeps every record exactly as it was, each in its place on the new screens.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/projectsTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Projects takes the new template and keeps every record where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "projects-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "projects");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "projects");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const site = await gate.create(ctx, "projects", { name: "Website", starts: day(-30), ends: day(60), status: "Active", health: "Amber" });
  await gate.create(ctx, "projects", { name: "Old", starts: day(-300), ends: day(-200), status: "Done" });
  await gate.create(ctx, "project_milestones", { project: site.id, milestone: "Design", due: day(2), done: false });
  const read = async () => Object.fromEntries(await Promise.all(["projects", "project_milestones"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("projects", "projects_shown", "name"), ["Website"]);
  assert.deepEqual(await shown("projects", "projects_shown_2", "name"), ["Old"]);
  assert.deepEqual(await shown("milestones", "project_milestones_shown", "milestone"), ["Design"]);
});
