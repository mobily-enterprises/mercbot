import assert from "node:assert/strict";
import test from "node:test";
import { isPersonal, isPrivate } from "../../packages/apps/src/shared/tableAccess.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Family health, remade on the ready-made pieces: an app made from the old template takes the new version and keeps
// every person and health event exactly as they were (the field it adds, Followed up, empty): a person's visits, and
// what's coming up.
const BEFORE = await templateBefore("familyHealthTemplateBefore.json");
const { TEMPLATES } = __testables;

test("an app on the old family health takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "family_health", slug: "family-health-update", before: BEFORE });
  const { gate } = home.apps;
  const maya = await gate.create(ctx, "family_members", { name: "Maya", allergies: "Penicillin" });
  await gate.create(ctx, "health_events", { member: maya.id, on: day(-100), kind: "Dentist", next_due: day(20) });
  await gate.create(ctx, "health_events", { member: maya.id, on: day(-10), kind: "Illness" });
  const before = await records(["family_members", "health_events"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // The new version adds a field (an event's Followed up), empty on every record it finds.
  const after = await records(["family_members", "health_events"]);
  const added = Object.fromEntries(Object.entries(after).map(([table, rows]) => [table, rows.map((row, at) =>
    Object.fromEntries(Object.entries(row).filter(([field, value]) => field in (before[table][at] ?? {}) || value !== null)))]));
  assert.deepEqual(added, before, "every record exactly as it was, the new field empty");
  assert.deepEqual(await shown("people", "family_members_shown", "name"), ["Maya"]);
  assert.deepEqual(await shown("member", "health_events_shown", "kind", { id: String(maya.id) }), ["Illness", "Dentist"]);
  assert.deepEqual(await shown("due", "health_events_shown", "kind"), ["Dentist"]);
});

// Family health said "Best kept private", yet a family shares it: every member of the home sees its people and their
// health events, as an install or update leaves them. It says so now.
test("Family health says everyone in the home sees it, as its install leaves its tables", async (context) => {
  const { home, takeUpdate } = await oldTemplateApp(context, { key: "family_health", slug: "family-health-shared", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const tables = (await home.apps.registry.loadTables(home.options)).filter((table) => ["family_members", "health_events"].includes(table.key));
  assert.deepEqual(tables.map((table) => [table.key, isPrivate(table), isPersonal(table)]).sort(), [["family_members", false, false], ["health_events", false, false]]);
  const { description } = TEMPLATES.find((template) => template.key === "family_health");
  assert.equal(description, "Each person's appointments, vaccinations, prescriptions and results, with what's due next. A family shares it: everyone in the home sees it.");
});
