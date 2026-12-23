import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { day } from "../support/templateTests.mjs";

// The CRM's Pipeline, Follow up and Worth, by stage, read as the owner reads them on a fresh install.

/** Leads on the home's contacts: each `[name, stage, value, days to its next step or null]`. */
async function leads(gate, ctx, rows) {
  for (const [name, stage, value, due] of rows) {
    const contact = await gate.create(ctx, "contacts", { name });
    await gate.create(ctx, "crm_contacts", { contact: contact.id, stage, value, next_step: `Call ${name}`, ...(due === null ? {} : { next_step_date: day(due) }) });
  }
}
const names = (records) => records.map((row) => row.contact?.label);

test("Follow up lists the open leads whose next step is due within 7 days, overdue ones too, soonest first", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "crm", "crm-follow-up");
  await leads(gate, ctx, [["Ana", "Qualified", 1000, 2], ["Ben", "Customer", 2000, 1], ["Cy", "Lost", 300, 1], ["Di", "Lead", 500, 8], ["Eve", "Lead", 400, -3], ["Flo", "Lead", 100, null]]);

  assert.deepEqual(names((await query("pipeline", "crm_contacts_shown_2")).records), ["Eve", "Ana"]);
});

test("Pipeline lists every lead but the lost ones", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "crm", "crm-pipeline");
  await leads(gate, ctx, [["Ana", "Qualified", 1000, 2], ["Ben", "Customer", 2000, 1], ["Cy", "Lost", 300, 1], ["Di", "Lead", 500, 8]]);

  // In the order of the stages (sort: stage).
  assert.deepEqual(names((await query("pipeline", "crm_contacts_shown")).records), ["Di", "Ana", "Ben"]);
});

test("Pipeline's Worth, by stage adds up the leads' value at each stage", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "crm", "crm-lead-worth");
  await leads(gate, ctx, [["Ana", "Qualified", 1000, 2], ["Bo", "Qualified", 2000, 3], ["Ben", "Customer", 4000, 1], ["Cy", "Lost", 300, 1], ["Di", "Lead", 500, 8]]);

  const { totals } = await query("pipeline", "byStage");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Customer", 1, 4000], ["Qualified", 2, 3000], ["Lead", 1, 500], ["Lost", 1, 300]]);
});

test("Deals' Worth, by stage adds up the deals' amount at each stage", async (context) => {
  const { gate, ctx, query } = await freshTemplateApp(context, "crm", "crm-deal-worth");
  for (const [title, stage, amount] of [["Fit-out", "New", 100000], ["Refresh", "Proposal", 500000], ["Support", "Proposal", 200000], ["Audit", "Won", 900000], ["Logo", "Lost", 40000]]) {
    await gate.create(ctx, "deals", { title, stage, amount });
  }

  const { totals } = await query("deals", "byStage");
  assert.deepEqual(totals.map((row) => [row.key, row.count, row.total]), [["Won", 1, 900000], ["Proposal", 2, 700000], ["New", 1, 100000], ["Lost", 1, 40000]]);
});
