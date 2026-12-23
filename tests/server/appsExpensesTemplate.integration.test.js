import assert from "node:assert/strict";
import test from "node:test";
import { asMember, day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Expense claims, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("expensesTemplateBefore.json");

const refused = (message) => ({ statusCode: 400, code: "apps_rule_refused", message });

test("an app on the old Expense claims takes the new template and keeps every record where it belongs", async (context) => {
  const { home, ctx, takeUpdate, records, shown } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-update", before: BEFORE });
  const { gate } = home.apps;
  const lyon = await gate.create(ctx, "expense_claims", { title: "Lyon", submitted: day(-2), status: "Submitted" });
  await gate.create(ctx, "expense_items", { claim: lyon.id, spent_on: day(-4), category: "Travel", description: "Train", amount: 12800 });
  await gate.create(ctx, "expense_claims", { title: "Offsite", status: "Draft" });
  const before = await records(["expense_claims", "expense_items"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["expense_claims", "expense_items"]), before, "every record exactly as it was");
  assert.deepEqual((await shown("claims", "expense_claims_shown", "title")).sort(), ["Lyon", "Offsite"]);
  assert.deepEqual(await shown("claims", "expense_claims_shown_2", "title"), ["Lyon"]);
});

// A claimant could approve or mark paid their own claim, though an approver decides it: a rule on saving now keeps
// approving, rejecting and paying (and taking one back) to the home's owners and admins (D-66, amended 2026-12-02). The
// rule's own tests prove each way of deciding, by whom; here, that the gate runs it on a person's save, with their role,
// and leaves a decided claim's other fields to its claimant.
test("on Expense claims only an owner or admin decides a claim", async (context) => {
  const { cleanup, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-deciding", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await asMember(home, cleanup, "Sam");
  const sams = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  await assert.rejects(gate.update(sam, "expense_claims", sams.id, { status: "Approved" }), refused("Only an owner or admin of this home approves, rejects or pays a claim."));
  await gate.update(ctx, "expense_claims", sams.id, { status: "Approved", approver: ctx.actor.id });
  await gate.update(sam, "expense_claims", sams.id, { notes: "Receipts attached" });
  const claims = (await home.apps.registry.loadTables(home.options)).find((table) => !table.obsolete && table.key === "expense_claims");
  const field = (key) => claims.fields.find((one) => !one.obsolete && one.key === key).id;
  const saved = await gate.get(ctx, "expense_claims", sams.id);
  assert.deepEqual([saved[field("status")], saved[field("notes")]], ["Approved", "Receipts attached"], "the owner's decision and Sam's notes");
});

// What is owed on an approved claim stays its claimant's (D-66): a member can't make it theirs, as the rule's own tests
// prove for each field; here, that the gate runs it on a member's save of the claim.
test("on Expense claims a member doesn't take over an approved claim", async (context) => {
  const { cleanup, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-claimant", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await asMember(home, cleanup, "Sam");
  const kim = await asMember(home, cleanup, "Kim");
  const sams = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  await gate.update(ctx, "expense_claims", sams.id, { status: "Approved", approver: ctx.actor.id });
  await assert.rejects(gate.update(kim, "expense_claims", sams.id, { claimant: kim.actor.id }),
    refused("Lyon is Approved: only an owner or admin of this home changes who claims it."));
});

// On a person's own copy (D-81) its one person is the home's only owner and its only claimant: refusing an owner their
// own claim left no one who could ever approve one (D-66, amended again 2026-12-02).
test("the home's only owner approves their own claim and marks it paid", async (context) => {
  const { home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-own-owner", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const mine = await gate.create(ctx, "expense_claims", { title: "Offsite", claimant: ctx.actor.id, status: "Submitted" });
  await gate.update(ctx, "expense_claims", mine.id, { status: "Approved", approver: ctx.actor.id });
  await gate.update(ctx, "expense_claims", mine.id, { status: "Paid" });
  const tables = await home.apps.registry.loadTables(home.options);
  const claims = tables.find((table) => !table.obsolete && table.key === "expense_claims");
  const status = claims.fields.find((field) => !field.obsolete && field.key === "status");
  assert.equal((await gate.get(ctx, "expense_claims", mine.id))[status.id], "Paid");
});

// A claim's total adds up its items, so a claimant who could still add or change items of an approved or paid claim
// raised what was approved: once it's Approved or Paid, only the home's owners and admins add, change or move its items,
// never a bot or a job (D-66, amended 2026-12-02). The rule's own tests prove each change, by whom; here, that the gate
// runs it on a person's save, and on a move out of an approved claim, which only the record as it was names.
test("on Expense claims an approved claim's items change only by an owner or admin", async (context) => {
  const { cleanup, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-settled-items", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await asMember(home, cleanup, "Sam");
  const item = (claim, amount) => ({ claim: claim.id, spent_on: "2026-11-17", category: "Travel", description: "Train", amount });
  const lyon = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  const train = await gate.create(sam, "expense_items", item(lyon, 12800));
  const offsite = await gate.create(sam, "expense_claims", { title: "Offsite", claimant: sam.actor.id, status: "Draft" });
  await gate.update(ctx, "expense_claims", lyon.id, { status: "Approved", approver: ctx.actor.id });
  const approved = refused("Lyon is approved: only an owner or admin of this home adds to it or changes what it claims.");
  await assert.rejects(gate.create(sam, "expense_items", item(lyon, 50000)), approved, "Sam adding an item");
  await assert.rejects(gate.update(sam, "expense_items", train.id, { claim: offsite.id }), approved, "Sam moving an item out");
  await gate.update(ctx, "expense_items", train.id, { amount: 12000 });
  const amount = (await home.apps.registry.loadTables(home.options)).find((table) => !table.obsolete && table.key === "expense_items").fields.find((field) => !field.obsolete && field.key === "amount");
  assert.deepEqual((await gate.read(ctx, "expense_items")).records.map((record) => record[amount.id]), [12000], "the owner's change, and none of Sam's");
});

test("on Expense claims an item put away while its claim was a draft comes back to it, once approved, only by an owner or admin", async (context) => {
  const { cleanup, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-restored-item", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await asMember(home, cleanup, "Sam");
  const lyon = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Draft" });
  const hotel = await gate.create(sam, "expense_items", { claim: lyon.id, spent_on: "2026-11-17", category: "Travel", description: "Hotel", amount: 50000 });
  await gate.markObsolete(sam, "expense_items", hotel.id);
  await gate.update(sam, "expense_claims", lyon.id, { status: "Submitted" });
  await gate.update(ctx, "expense_claims", lyon.id, { status: "Approved", approver: ctx.actor.id });
  const approved = refused("Lyon is approved: only an owner or admin of this home adds to it or changes what it claims.");
  await assert.rejects(gate.restore(sam, "expense_items", hotel.id), approved, "Sam bringing the hotel back into the approved claim");
  assert.equal((await gate.get(ctx, "expense_items", hotel.id)).obsolete, true, "it stays put away");
  assert.equal((await gate.restore(ctx, "expense_items", hotel.id)).obsolete, false, "an owner brings it back");
});
