import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// To-dos, remade on the ready-made pieces (the reshape of D-174's Plant care): an app made from the old template (named
// lists and their to-dos on the shared tables, five main screens) takes the new version with Has updates and keeps every
// record exactly as it was, each now in the right place: its to-dos on their lists, the late ones under Overdue, the
// finished ones under Done, and a subtask under its to-do.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/todosTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old To-dos takes the new one and keeps its to-dos, each where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "todos-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "todos");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "todos");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const at = (days) => new Date(Date.now() + days * 86400000).toISOString();
  const me = String(home.userId);
  const garden = await gate.create(ctx, "todo_lists", { name: "Garden", owner: me });
  await gate.create(ctx, "todo_lists", { name: "Old projects", archived: true });
  const mow = await gate.create(ctx, "todos", { title: "Mow the lawn", todo_list: garden.id, assignee: me, status: "Doing", priority: "High", due: at(-2), notes: "Front and back" });
  await gate.create(ctx, "todos", { title: "Buy bulbs", todo_list: garden.id, assignee: me, status: "To do", due: at(3) });
  await gate.create(ctx, "todos", { title: "Fix the fence", todo_list: garden.id, status: "Done", done_on: at(-1) });
  await gate.create(ctx, "todos", { title: "Fill the petrol can", parent: mow.id, status: "To do" });
  await gate.create(ctx, "todos", { title: "Call the council", assignee: me });
  const before = (await gate.read(ctx, "todos")).records;
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual((await gate.read(ctx, "todos")).records, before, "every to-do exactly as it was");
  const shown = async (screen, query, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query, params })).records.map((row) => row.title ?? row.name);
  // To-dos: every open one (never a subtask), soonest first, one with no status still to do; mine in the pane.
  assert.deepEqual(await shown("todos", "todos_shown"), ["Mow the lawn", "Buy bulbs", "Call the council"]);
  assert.deepEqual(await shown("todos", "todos_shown_2"), ["Mow the lawn", "Buy bulbs", "Call the council"]);
  // Lists: live ones, and the archived one apart.
  assert.deepEqual((await shown("lists", "todo_lists_shown")).sort(), ["Garden", "General"]);
  assert.deepEqual(await shown("lists", "todo_lists_shown_2"), ["Old projects"]);
  // A list's page: its open to-dos (never their subtasks), and what's done.
  assert.deepEqual(await shown("todo_list", "todos_shown", { id: String(garden.id) }), ["Mow the lawn", "Buy bulbs"]);
  assert.deepEqual(await shown("todo_list", "todos_shown_2", { id: String(garden.id) }), ["Fix the fence"]);
  // A to-do's page: as it was, with its subtasks.
  const page = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "task", query: "todos_record", params: { id: String(mow.id) } })).record;
  assert.deepEqual([page.title, page.status, page.priority, page.notes], ["Mow the lawn", "Doing", "High", "Front and back"]);
  assert.deepEqual(await shown("task", "todos_shown", { id: String(mow.id) }), ["Fill the petrol can"]);
});
