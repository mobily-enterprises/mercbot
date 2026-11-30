import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Chores and points, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every chore exactly as it was, each in its place: what's to do by when, what's waiting for a grown-up's OK,
// and the points.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/choresTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old chores takes the new template and keeps every record where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "chores-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "chores");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "chores");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(1), status: "To do" });
  await gate.create(ctx, "chores", { task: "Tidy up", who: "Theo", points: 5, due: day(-1), status: "Done" });
  await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: day(-3), status: "Approved" });
  await gate.create(ctx, "chores", { task: "Water plants", who: "Theo", points: 1, due: day(2) });
  const read = async () => Object.fromEntries(await Promise.all(["chores"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("chores", "chores_shown", "task"), ["Feed the cat", "Water plants"]);
  assert.deepEqual(await shown("chores", "chores_shown_2", "task"), ["Tidy up"]);
});
