import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asOwner, at, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// To-dos, remade on the ready-made pieces (the reshape of D-174's Plant care): an app made from the old template (named
// lists and their to-dos on the shared tables, five main screens) takes the new version with Has updates and keeps every
// record exactly as it was, each now in the right place: its to-dos on their lists, the late ones under Overdue, the
// finished ones under Done, and a subtask under its to-do. The update adds each to-do's count of open subtasks (a
// rollup, 26625d0c), which the old template had none of.
const BEFORE = await templateBefore("todosTemplateBefore.json");

test("an app on the old To-dos takes the new one and keeps its to-dos, each where it belongs", async (context) => {
  // Today stands still while the test runs: the records' dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate, query } = await oldTemplateApp(context, { key: "todos", slug: "todos-update", before: BEFORE });
  const { gate } = home.apps;
  const me = String(home.userId);
  const garden = await gate.create(ctx, "todo_lists", { name: "Garden", owner: me });
  await gate.create(ctx, "todo_lists", { name: "Old projects", archived: true });
  const mow = await gate.create(ctx, "todos", { title: "Mow the lawn", todo_list: garden.id, assignee: me, status: "Doing", priority: "High", due: at(-2), notes: "Front and back" });
  await gate.create(ctx, "todos", { title: "Buy bulbs", todo_list: garden.id, assignee: me, status: "To do", due: at(3) });
  await gate.create(ctx, "todos", { title: "Fix the fence", todo_list: garden.id, status: "Done", done_on: at(-1) });
  await gate.create(ctx, "todos", { title: "Fill the petrol can", parent: mow.id, status: "To do" });
  await gate.create(ctx, "todos", { title: "Call the council", assignee: me });
  const before = (await gate.read(ctx, "todos")).records;

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const openSubtasks = (await gate.tableFor("todos", home.options)).table.fields.find((field) => field.key === "open_subtasks").id;
  // Mow the lawn has one, Fill the petrol can (still to do); no other to-do has a subtask.
  assert.deepEqual(
    (await gate.read(ctx, "todos")).records,
    before.map((record) => ({ ...record, [openSubtasks]: String(record.id) === String(mow.id) ? 1 : 0 })),
    "every to-do exactly as it was, its open subtasks counted"
  );
  const shown = async (screen, name, params) => (await query(screen, name, params)).map((row) => row.title ?? row.name);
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

// To-dos' add form starts Who does it at the person adding the to-do and Priority at Normal (D-241): a to-do added with
// only its title is theirs, at the usual priority, as the form showed it.
test("a to-do added from To-dos with only its title is the person's own, at Normal priority", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "todos-add" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "todos");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { definition } = await home.apps.apps.get(app.slug, { running: true, botNames: false }, home.options);
  const content = definition.screens.todos.content;
  const dialog = content.findIndex((part) => part.type === "dialog" && part.title === "Add a to-do");
  await home.apps.runtime.action(ctx, { slug: app.slug, screen: "todos", path: `content/${dialog}/content/0/buttons/0/do`, values: { title: "Buy compost" } });
  const { fields } = (await home.apps.gate.tableFor("todos", home.options)).table;
  const id = Object.fromEntries(fields.map((field) => [field.key, field.id]));
  const records = (await home.apps.gate.read(ctx, "todos")).records;
  assert.deepEqual(records.map((row) => [row[id.title], String(row[id.assignee]?.id), row[id.priority], row[id.status]]), [["Buy compost", String(home.userId), "Normal", "To do"]]);
});
