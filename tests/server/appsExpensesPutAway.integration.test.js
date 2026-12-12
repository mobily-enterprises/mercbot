import assert from "node:assert/strict";
import test from "node:test";
import { freshTemplateApp } from "../support/freshTemplateApp.mjs";
import { asMember } from "../support/templateTests.mjs";

// The person's choice (2026-12-12, D-301): a claimant who put away an item of an approved or paid claim lowered what was
// approved, as rules saw only creates and updates. Expense claims' rule on its items now runs as one is put away too, so
// once a claim is approved or paid only the home's owners and admins put its items away, whichever way: one, several at
// once, or a change of many records.

const APPROVED = { statusCode: 400, code: "apps_rule_refused", message: "Lyon is approved: only an owner or admin of this home adds to it or changes what it claims." };

/** Sam's claim, Lyon, with a hotel on it, approved by the owner; and Sam's draft, Offsite, with its markers. */
async function claims(context, slug) {
  const app = await freshTemplateApp(context, "expenses", slug);
  const { gate, ctx, cleanup, home } = app;
  const sam = await asMember(home, cleanup, "Sam");
  const item = (claim, description, amount) => gate.create(sam, "expense_items", { claim: claim.id, spent_on: "2026-11-17", category: "Lodging", description, amount });
  const lyon = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  const hotel = await item(lyon, "Hotel", 50000);
  const offsite = await gate.create(sam, "expense_claims", { title: "Offsite", claimant: sam.actor.id, status: "Draft" });
  const markers = await item(offsite, "Markers", 2399);
  await gate.update(ctx, "expense_claims", lyon.id, { status: "Approved", approver: ctx.actor.id });
  const putAway = async (id) => (await gate.get(ctx, "expense_items", id, { includeObsolete: true })).obsolete;
  return { ...app, sam, lyon, hotel, markers, putAway };
}

test("on Expense claims a claimant doesn't put away an item of an approved claim", async (context) => {
  const { gate, sam, hotel, putAway } = await claims(context, "expenses-put-away-one");
  await assert.rejects(gate.markObsolete(sam, "expense_items", hotel.id), APPROVED);
  assert.equal(await putAway(hotel.id), false);
});

test("on Expense claims a claimant doesn't put away items of an approved claim several at once", async (context) => {
  const { gate, sam, hotel, markers, putAway } = await claims(context, "expenses-put-away-many");
  await assert.rejects(gate.markObsoleteMany(sam, "expense_items", [markers.id, hotel.id]), APPROVED);
  assert.deepEqual([await putAway(markers.id), await putAway(hotel.id)], [false, false], "all or none");
});

test("on Expense claims a claimant's change of many records doesn't put away an item of an approved claim", async (context) => {
  const { gate, sam, hotel, putAway } = await claims(context, "expenses-put-away-sheet");
  assert.deepEqual(await gate.changeRecords(sam, "expense_items", [{ id: hotel.id, obsolete: true }]), { changed: 0, obsolete: 0, checked: 0, errors: [{ row: 2, message: APPROVED.message }] });
  assert.equal(await putAway(hotel.id), false);
});

test("on Expense claims an owner puts away an item of an approved claim", async (context) => {
  const { gate, ctx, hotel, putAway } = await claims(context, "expenses-put-away-owner");
  await gate.markObsolete(ctx, "expense_items", hotel.id);
  assert.equal(await putAway(hotel.id), true);
});

test("on Expense claims a claimant puts away an item of their draft claim", async (context) => {
  const { gate, sam, markers, putAway } = await claims(context, "expenses-put-away-draft");
  await gate.markObsolete(sam, "expense_items", markers.id);
  assert.equal(await putAway(markers.id), true);
});
