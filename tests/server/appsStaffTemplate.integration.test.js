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
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "staff", slug: "staff-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "staff", { name: "Ana", job_title: "Designer", status: "Active" });
  await gate.create(ctx, "staff", { name: "Old Joe", status: "Left" });
  const before = await records(["staff"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["staff"]), before, "every record exactly as it was");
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
  assert.equal(staff.definition.screens.private.content[0].value, "Everyone sees salaries and HR notes until an owner or admin makes them private in App details → Data → Staff private details.");
});
