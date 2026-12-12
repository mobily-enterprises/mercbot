import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { celSchema, evaluateFormula, formulaRecord } from "../../packages/apps/src/shared/formulas.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";

// The Hiring pipeline, remade on the ready-made pieces: an app made from the old template takes the new version with
// Has updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("hiringTemplateBefore.json");

test("an app on the old Hiring pipeline takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, shown } = await oldTemplateApp(context, { key: "hiring", slug: "hiring-update", before: BEFORE });
  const { gate } = home.apps;
  await gate.create(ctx, "candidates", { name: "Ada", role: "Designer", stage: "Interview" });
  await gate.create(ctx, "candidates", { name: "Ben", role: "Designer", stage: "Hired" });
  // Each record's values, leaving out the empty ones: the new version's fields (a role's opening, applied on, next step
  // on) are empty on the records it found.
  const filled = (record) => Object.fromEntries(Object.entries(record).filter(([, value]) => value !== null));
  const read = async () => Object.fromEntries(await Promise.all(["candidates"].map(async (table) => [table, (await gate.read(ctx, table)).records.map(filled)])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  assert.deepEqual(await shown("candidates", "candidates_shown", "name"), ["Ada"]);
  assert.deepEqual(await shown("candidates", "candidates_shown_2", "name"), ["Ben"]);
});

// Roles became links to the Job openings table Shortlist keeps (Hiring's roles-as-openings upgrade): a candidate's role,
// written as text, is linked to the opening of that title (case and spaces aside; the first made, where two have it), and a
// role no opening has stays as written, its link empty. Nothing is deleted.
test("an app on the old Hiring pipeline links each candidate's role to the job opening of that title, and keeps a role with none as written", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "hiring", slug: "hiring-roles", before: BEFORE });
  const { gate } = home.apps;
  // Shortlist, the app's bot, made its Job openings table as it was added.
  const catalog = createTableCatalog({ registry: home.apps.registry, gate });
  await catalog.ensureOwnTable(ctx, LIBRARY.get("recruiting-coordinator").tables.find((table) => table.key === "job_openings"));
  const designer = await gate.create(ctx, "job_openings", { title: "Designer", status: "Open" });
  await gate.create(ctx, "job_openings", { title: "Developer", status: "Open" });
  // Two openings of one title: a role is linked to the one made first.
  await gate.create(ctx, "job_openings", { title: "designer", status: "Closed" });
  await gate.create(ctx, "candidates", { name: "Ada", role: "Designer", stage: "Interview" });
  await gate.create(ctx, "candidates", { name: "Ben", role: "  designer ", stage: "Hired" });
  await gate.create(ctx, "candidates", { name: "Cy", role: "Barista", stage: "Applied" });
  await gate.create(ctx, "candidates", { name: "Dee", stage: "Applied" });

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  const tables = await home.apps.registry.loadTables(home.options);
  const candidates = tables.find((table) => table.key === "candidates");
  const keyOf = new Map(candidates.fields.map((field) => [field.id, field.key]));
  const byKey = (record) => Object.fromEntries(Object.entries(record).filter(([id]) => keyOf.has(id)).map(([id, value]) => [keyOf.get(id), value]));
  const rows = (await gate.read(ctx, "candidates")).records.map(byKey).sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(rows.map((row) => [row.name, row.opening?.id ?? null, row.role ?? null]), [
    ["Ada", String(designer.id), "Designer"],
    ["Ben", String(designer.id), "designer"],
    ["Cy", null, "Barista"],
    ["Dee", null, null]
  ]);
  // The list keeps those not yet decided (Ben, hired, is under Decided), each with its opening under its name; a role no
  // opening matched is said above its name as written, where it would otherwise say no role at all.
  const list = (await home.apps.runtime.query(ctx, { slug: app.slug, screen: "candidates", query: "candidates_shown" })).records;
  const { definition } = await home.apps.apps.get(app.slug, { version: "live" }, home.options);
  const part = expandApp(definition, tables).screens.candidates.content.find((entry) => entry.type === "list" && entry.rows === "=data.candidates_shown");
  const above = (row) => evaluateFormula({ row: celSchema(candidates) }, part.overline ?? '=""', { row: formulaRecord(candidates, row) });
  assert.deepEqual(list.map((row) => [row.name, row.opening?.label ?? null, above(row)]).sort(), [
    ["Ada", "Designer", ""],
    ["Cy", null, "Barista"],
    ["Dee", null, ""]
  ]);
});
