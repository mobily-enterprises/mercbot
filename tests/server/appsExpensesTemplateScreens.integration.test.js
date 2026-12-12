import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";

// Expense claims' Approve and its Spending screen, on a fresh install, as the owner uses them.

test("Approve on a submitted claim makes whoever pressed it its approver", async (context) => {
  const { gate, ctx, press, query } = await freshTemplateApp(context, "expenses", "expenses-approve");
  const lyon = await gate.create(ctx, "expense_claims", { title: "Lyon", submitted: "2026-06-05", status: "Submitted" });
  await press("claim", "content/4/content/1/do", { id: String(lyon.id) });
  const { record } = await query("claim", "item", { id: String(lyon.id) });
  assert.deepEqual([record.status, record.approver?.id], ["Approved", ctx.actor.id]);
});

/** Lyon's items in May and June, and the offsite's in June. */
async function spent(gate, ctx) {
  const lyon = await gate.create(ctx, "expense_claims", { title: "Lyon", status: "Submitted" });
  const offsite = await gate.create(ctx, "expense_claims", { title: "Offsite", status: "Draft" });
  for (const [claim, spent_on, category, amount] of [[lyon, "2026-05-28", "Travel", 12800], [lyon, "2026-06-02", "Travel", 4000], [lyon, "2026-06-02", "Meals", 6340], [offsite, "2026-06-10", "Supplies", 2399]]) {
    await gate.create(ctx, "expense_items", { claim: claim.id, spent_on, category, description: `${category} on ${spent_on}`, amount });
  }
}

test("Spending adds up what was spent in each category, with a grand total", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "expenses", "expenses-categories");
  await spent(gate, ctx);
  const { totals, grandTotal } = await query("spending", "byCategory");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Travel", 2, 16800], ["Meals", 1, 6340], ["Supplies", 1, 2399]]);
  assert.equal(grandTotal.total, 25539);
});

test("Spending adds up what was spent in each month", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "expenses", "expenses-months");
  await spent(gate, ctx);
  const { totals } = await query("spending", "byMonth");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["2026-05-01", 1, 12800], ["2026-06-01", 3, 12739]]);
});
