import assert from "node:assert/strict";
import test from "node:test";
import { isPrivate } from "../../packages/apps/src/shared/tableAccess.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Staff records, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("staffTemplateBefore.json");
const { TEMPLATES } = __testables;

test("an app on the old Staff records takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "staff", slug: "staff-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "staff", { name: "Ana", job_title: "Designer", status: "Active" });
  await gate.create(ctx, "staff", { name: "Old Joe", status: "Left" });
  const read = async () => Object.fromEntries(await Promise.all(["staff"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual(await shown("directory", "staff_shown", "name"), ["Ana"]);
  assert.deepEqual(await shown("directory", "staff_shown_2", "name"), ["Old Joe"]);
});

// A template can't make a table private as it installs (D-138), so Staff private details is everyone's in the home until
// an owner or admin chooses who can see it; the template promised "a table only chosen people can open" all the same.
// What it says now is what an install gives, and where to make it private.
test("Staff records says its private details are everyone's until an owner or admin makes the table private, as an install leaves them", async (context) => {
  const { home, takeUpdate } = await oldTemplateApp(context, { key: "staff", slug: "staff-private", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const table = (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "staff_private");
  assert.equal(isPrivate(table), false, "everyone in the home reads it, once installed or updated");
  const staff = TEMPLATES.find((template) => template.key === "staff");
  assert.doesNotMatch(staff.description, /only chosen people/u);
  assert.match(staff.description, /an owner or admin makes (it|that table) private/u);
  assert.equal(staff.definition.screens.private.content[0].value, "Salaries and HR notes. Everyone in the home sees them until an owner or admin makes this table private (Data → Who can see it).");
});
