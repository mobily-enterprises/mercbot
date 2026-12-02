import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Workouts, remade on the ready-made pieces: an app made from the old template takes the new version and keeps every
// workout exactly as it was, newest first, and on the calendar. Each workout becomes its logger's own (the review's Q20):
// workouts read as each person's own, yet every member of the home saw them.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/workoutsTemplateBefore.json", import.meta.url), "utf8"));

/** Kim, a member of the home beside its owner, and her gate ctx. */
async function kimIn(home, knex, cleanup) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [kim] = await knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `kim-${stamp}`, email: `kim-${stamp}@example.com`, username: `kim${stamp}`, display_name: "Kim" }).returning("id");
  const kimId = String(kim.id ?? kim);
  cleanup.after(() => knex("users").where({ id: kimId }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: kimId, role_sid: "member", status: "active" });
  return { options: home.memberOptions(kimId, home.workspace, { role: "member", permissions: [] }), actor: { type: "person", id: kimId, name: "Kim" }, via: { kind: "data" } };
}

test("an app on the old workouts takes the new template, keeps every record where it belongs, and each workout becomes its logger's own", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "workouts-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "workouts");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "workouts");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  await gate.create(ctx, "workouts", { on: day(-3), kind: "Run", minutes: 30, distance_km: 5 });
  await gate.create(ctx, "workouts", { on: day(-1), kind: "Swim", minutes: 40 });
  const kim = await kimIn(home, knex, cleanup);
  await gate.create(kim, "workouts", { on: day(-2), kind: "Yoga", minutes: 20 });
  const read = async () => Object.fromEntries(await Promise.all(["workouts"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const fieldId = (key) => tables.find((table) => table.key === "workouts").fields.find((field) => field.key === key).id;
  const whose = fieldId("whose");
  const kimsId = before.workouts.find((record) => record[fieldId("kind")] === "Yoga").id;
  const after = await read();
  assert.deepEqual(after.workouts.map(({ [whose]: _whose, ...record }) => record), before.workouts.filter((record) => record.id !== kimsId), "every record exactly as it was, Kim's now hers alone");
  assert.deepEqual(after.workouts.map((record) => record[whose]?.id), after.workouts.map(() => String(home.userId)), "Pat's own");
  assert.deepEqual((await gate.read(kim, "workouts")).records.map((record) => [record.id, record[whose]?.id]), [[kimsId, kim.actor.id]], "Kim's own");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("log", "workouts_shown", "kind"), ["Swim", "Run"]);
  assert.equal((await query("calendar", "workouts_shown")).length, 2);
});
