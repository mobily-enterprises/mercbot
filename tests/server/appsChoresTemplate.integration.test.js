import assert from "node:assert/strict";
import test from "node:test";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { buttonsOf } from "../../packages/apps/src/shared/presses.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { appsHome } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { asMember, asOwner, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Chores and points, remade on the ready-made pieces: an app made from the old template takes the new version and
// keeps every chore exactly as it was, each in its place: what's to do by when, what's waiting for a grown-up's OK,
// and the points.
const BEFORE = await templateBefore("choresTemplateBefore.json");

/** A home of its own with Chores and points installed as it is now, and published: its cleanup, home, ctx and app. */
async function freshChores(context, slug) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "chores");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  return { cleanup, home, ctx, app };
}

test("an app on the old chores takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "chores", slug: "chores-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(1), status: "To do" });
  await gate.create(ctx, "chores", { task: "Tidy up", who: "Theo", points: 5, due: day(-1), status: "Done" });
  await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: day(-3), status: "Approved" });
  await gate.create(ctx, "chores", { task: "Water plants", who: "Theo", points: 1, due: day(2) });
  const before = await records(["chores"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Every record exactly as it was, the chore each comes after (a field the update adds) empty, and one saved without a
  // status marked To do by the update's upgrade (chores-to-do), so its chip says so.
  const fields = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "chores").fields;
  const [after, status] = ["after", "status"].map((key) => fields.find((field) => field.key === key).id);
  const expected = before.chores.map((chore) => ({ ...chore, [after]: null, [status]: chore[status] ?? "To do" }));
  assert.deepEqual(await records(["chores"]), { chores: expected }, "every record as it was, its status filled in");
  assert.deepEqual(await shown("chores", "chores_shown", "task"), ["Feed the cat", "Water plants"]);
  assert.deepEqual(await shown("chores", "chores_shown_2", "task"), ["Tidy up"]);
});

// "A grown-up approves" was only a button any member (a child too) could press: a rule on saving now keeps approving, taking
// an approval back and changing an approved chore's points to the home's owners and admins (D-66, amended 2026-12-02).
// The rule's own tests (chores.json, run by appsTemplateScripts.test.js) prove each of its cases; this proves it runs on
// the app's saves.
test("on Chores and points the grown-ups' rule runs on saving, refusing a child's approval and letting their note through", async (context) => {
  const { cleanup, home, ctx } = await freshChores(context, "chores-approving");
  const { gate } = home.apps;
  const maya = await asMember(home, cleanup, "Maya");
  const done = await gate.create(maya, "chores", { task: "Tidy up", who: "Maya", points: 5, status: "Done" });
  await assert.rejects(gate.update(maya, "chores", done.id, { status: "Approved" }), {
    statusCode: 400,
    code: "apps_rule_refused",
    message: "Only a grown-up (an owner or admin of this home) approves a chore."
  });
  await gate.update(ctx, "chores", done.id, { status: "Approved" });
  await gate.update(maya, "chores", done.id, { notes: "Bed made too" });
  const notes = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "chores").fields.find((field) => field.key === "notes").id;
  assert.equal((await gate.get(ctx, "chores", done.id))[notes], "Bed made too");
});

// Two grown-ups approving the same chore at the same moment each find no next one made yet: the chores' After and Due
// are unique together (brought by the update), so one makes it and the other finds it made, and only one comes back.
test("on Chores and points, two approvals of a chore at the same moment make its next one once", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "chores", slug: "chores-at-once", before: await templateBefore("choresNoRepeatTemplateBefore.json") });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const daily = await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(0), status: "Approved", repeat: "Every day" });
  // Each approval's own step, run at the same moment: the scripts' workers read and make side by side.
  const makeNext = () => home.apps.scripts.runNamed("action", app.id, "make_next", { id: String(daily.id) }, { kind: "button" }, null, home.options);
  const made = await Promise.all([makeNext(), makeNext(), makeNext(), makeNext()]);
  assert.deepEqual(made.map((answer) => answer.made).sort(), [0, 0, 0, 1]);
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "chores");
  const idOf = (key) => table.fields.find((field) => field.key === key).id;
  const rows = (await gate.read(ctx, "chores")).records.sort((a, b) => Number(a.id) - Number(b.id)).map((row) => [row[idOf("due")], row[idOf("status")]]);
  assert.deepEqual(rows, [[day(0), "Approved"], [day(1), "To do"]]);
});

// The person's answer to the review's question (2026-12-12): a chore that repeats comes back. A grown-up's Approve makes
// the next one, To do, its due day one day on for Every day and seven for Every week (a chore done once makes none), and
// taking the approval back (the tick's Undo, or Mark as not done on its page) takes away the next one it made, unless
// that one was ticked done already.
test("on Chores and points, approving a chore that repeats makes the next one, and taking the approval back takes it away", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "chores", slug: "chores-repeat", before: await templateBefore("choresNoRepeatTemplateBefore.json") });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate, runtime } = home.apps;
  const daily = await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(0), status: "Done", repeat: "Every day" });
  const weekly = await gate.create(ctx, "chores", { task: "Tidy up", who: "Theo", points: 5, due: day(-1), status: "Done", repeat: "Every week" });
  const once = await gate.create(ctx, "chores", { task: "Wash the car", who: "Maya", points: 8, due: day(-2), status: "Done", repeat: "Once" });
  const tick = (path, chore) => runtime.action(ctx, { slug: app.slug, version: "live", screen: "chores", path: `content/2/content/1/leading/checkbox/${path}`, row: String(chore.id), params: {}, values: {} });
  const notDone = (chore) => runtime.action(ctx, { slug: app.slug, version: "live", screen: "chore", path: "content/4/content/2/do", params: { id: String(chore.id) }, values: {} });
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "chores");
  const keyOf = new Map(table.fields.map((field) => [field.id, field.key]));
  const names = new Map([[String(daily.id), "Feed the cat"], [String(weekly.id), "Tidy up"], [String(once.id), "Wash the car"]]);
  // Every live chore: its task, due day, status, repeat and the chore it comes after, in the order they were made.
  const chores = async () => (await gate.read(ctx, "chores")).records
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((row) => {
      const value = (key) => row[[...keyOf].find(([, name]) => name === key)[0]] ?? null;
      return [value("task"), value("due"), value("status"), value("repeat"), value("after") === null ? null : names.get(String(value("after")))];
    });

  await tick("do", daily);
  await tick("do", weekly);
  await tick("do", once);
  const made = [
    ["Feed the cat", day(0), "Approved", "Every day", null],
    ["Tidy up", day(-1), "Approved", "Every week", null],
    ["Wash the car", day(-2), "Approved", "Once", null],
    ["Feed the cat", day(1), "To do", "Every day", "Feed the cat"],
    ["Tidy up", day(6), "To do", "Every week", "Tidy up"]
  ];
  assert.deepEqual(await chores(), made);

  // The tick's Undo takes the approval back and the next one away.
  await tick("undo", daily);
  assert.deepEqual(await chores(), [["Feed the cat", day(0), "Done", "Every day", null], made[1], made[2], made[4]]);

  // A next one ticked done already stays when the approval is taken back on its page.
  const next = (await gate.read(ctx, "chores")).records.find((row) => Number(row.id) > Number(once.id));
  await gate.update(ctx, "chores", next.id, { status: "Done" });
  await notDone(weekly);
  assert.deepEqual(await chores(), [
    ["Feed the cat", day(0), "Done", "Every day", null],
    ["Tidy up", day(-1), "To do", "Every week", null],
    made[2],
    ["Tidy up", day(6), "Done", "Every week", "Tidy up"]
  ]);
});

// The person's answer to the review's question (2026-12-12): a chore's Edit form leaves its status to the buttons, so a
// grown-up approves through Approve, which makes the next one of a chore that repeats; an Edit to Approved made none.
test("on Chores and points a chore's Edit form leaves its status to the buttons, so approving always makes the next one", async (context) => {
  const { home, ctx, app } = await freshChores(context, "chores-edit");
  const { gate, runtime } = home.apps;
  const template = __testables.TEMPLATES.find((entry) => entry.key === "chores");
  const tables = template.tables.map((table) => ({ id: table.key, key: table.key, label: table.key, obsolete: false, fields: table.fields.map((field) => ({ id: field.key, key: field.key, label: field.label || field.key, type: field.type, options: field, obsolete: false })) }));
  const save = buttonsOf(expandApp(template.definition, tables).screens.chore).find((button) => button.form && button.label === "Save");
  const chore = await gate.create(ctx, "chores", { task: "Feed the cat", who: "Maya", points: 2, due: day(0), status: "Done", repeat: "Every day" });
  await runtime.action(ctx, { slug: app.slug, version: "live", screen: "chore", path: save.press, params: { id: String(chore.id) }, values: { status: "Approved", notes: "Bowl washed too" } });
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "chores");
  const idOf = (key) => table.fields.find((field) => field.key === key).id;
  const rows = (await gate.read(ctx, "chores")).records.map((row) => [row[idOf("task")], row[idOf("status")], row[idOf("notes")]]);
  assert.deepEqual(rows, [["Feed the cat", "Done", "Bowl washed too"]]);
});
