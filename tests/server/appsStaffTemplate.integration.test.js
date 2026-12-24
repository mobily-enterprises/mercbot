import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { asMember, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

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

// A new install keeps Staff private details to the home's owners and admins (D-138, amended 2026-12-23:
// appsTemplateAccess.integration.test.js). An older home's, made open before the template said so, takes the template's
// access with the first update an owner or admin takes; a member's update leaves it as the home has it.
const kept = { read: "managers", change: "managers", people: [] };
const accessOf = async (home) => (await home.apps.registry.loadTables(home.options)).find((entry) => entry.key === "staff_private").access;

test("an owner's update keeps an older home's open private details to owners and admins, and Staff records says where", async (context) => {
  const { home, cleanup, takeUpdate } = await oldTemplateApp(context, { key: "staff", slug: "staff-private", before: BEFORE });
  assert.equal(await accessOf(home), null, "everyone's, as the old template made it");
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  assert.deepEqual(await accessOf(home), kept);
  const kim = await asMember(home, cleanup, "Kim");
  await assert.rejects(home.apps.gate.read(kim, "staff_private"), { statusCode: 403, code: "apps_table_private" });
  const staff = TEMPLATES.find((template) => template.key === "staff");
  assert.match(staff.description, /only the home's owners and admins see unless one of them lets more people in/u);
  assert.equal(staff.definition.screens.private.content[0].value, "Only owners and admins see salaries and HR notes, unless one of them lets more people in: App details → Data → Staff private details.");
});

test("a member's update leaves an older home's open private details as the home has them", async (context) => {
  const staff = TEMPLATES.find((template) => template.key === "staff");
  // The template as it was the day before it kept the table to owners and admins: its upgrades all run, so a member
  // may take its update.
  const before = { ...structuredClone(staff), tables: staff.tables.map(({ access: _access, ...table }) => structuredClone(table)) };
  const { home, cleanup, takeUpdate } = await oldTemplateApp(context, { key: "staff", slug: "staff-member-update", before });
  const kim = await asMember(home, cleanup, "Kim");
  assert.deepEqual(await takeUpdate(kim), { updated: true, forked: false });
  assert.equal(await accessOf(home), null, "still everyone's");
});
