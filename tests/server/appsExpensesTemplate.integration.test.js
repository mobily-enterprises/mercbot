import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Expense claims, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("expensesTemplateBefore.json");

test("an app on the old Expense claims takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, app, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-update", before: BEFORE });
  const { gate } = home.apps;
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const lyon = await gate.create(ctx, "expense_claims", { title: "Lyon", submitted: day(-2), status: "Submitted" });
  await gate.create(ctx, "expense_items", { claim: lyon.id, spent_on: day(-4), category: "Travel", description: "Train", amount: 12800 });
  await gate.create(ctx, "expense_claims", { title: "Offsite", status: "Draft" });
  const read = async () => Object.fromEntries(await Promise.all(["expense_claims", "expense_items"].map(async (table) => [table, (await gate.read(ctx, table)).records])));
  const before = await read();

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await read(), before, "every record exactly as it was");
  const query = async (screen, name, params = {}) => (await home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params })).records;
  const shown = async (screen, name, field, params = {}) => (await query(screen, name, params)).map((row) => row[field]);
  assert.deepEqual((await shown("claims", "expense_claims_shown", "title")).sort(), ["Lyon", "Offsite"]);
  assert.deepEqual(await shown("claims", "expense_claims_shown_2", "title"), ["Lyon"]);
});
