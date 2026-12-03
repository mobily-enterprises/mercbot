import assert from "node:assert/strict";
import test from "node:test";
import { oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Expense claims, remade on the ready-made pieces: an app made from the old template takes the new version with Has
// updates and keeps every record exactly as it was, each in its place on the new screens.
const BEFORE = await templateBefore("expensesTemplateBefore.json");

/** A member of the home beside its owner (`name`), and their gate ctx. */
async function memberIn(home, knex, cleanup, name) {
  const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
  const [row] = await knex("users").insert({ auth_provider: "test", auth_provider_user_sid: `${name}-${stamp}`, email: `${name.toLowerCase()}-${stamp}@example.com`, username: `${name.toLowerCase()}${stamp}`, display_name: name }).returning("id");
  const id = String(row.id ?? row);
  cleanup.after(() => knex("users").where({ id }).del());
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: id, role_sid: "member", status: "active" });
  return { options: home.memberOptions(id, home.workspace, { role: "member", permissions: [] }), actor: { type: "person", id, name }, via: { kind: "data" } };
}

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

// A claimant could approve or mark paid their own claim, though an approver decides it: a rule on saving now keeps
// approving, rejecting and paying (and taking one back) to the home's owners and admins (D-66, amended 2026-12-02).
test("on Expense claims only an owner or admin decides a claim", async (context) => {
  const { cleanup, knex, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-deciding", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await memberIn(home, knex, cleanup, "Sam");
  const bot = { ...ctx, actor: { type: "bot", id: "7", name: "Tally" } };
  const refused = (message) => ({ statusCode: 400, code: "apps_rule_refused", message });
  const deciding = refused("Only an owner or admin of this home approves, rejects or pays a claim.");
  const sams = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  for (const status of ["Approved", "Rejected", "Paid"]) {
    await assert.rejects(gate.update(sam, "expense_claims", sams.id, { status }), deciding, `Sam, ${status}`);
    await assert.rejects(gate.update(bot, "expense_claims", sams.id, { status }), deciding, `a bot, ${status}`);
  }
  await assert.rejects(gate.create(sam, "expense_claims", { title: "Sneaky", claimant: sam.actor.id, status: "Approved" }), deciding);
  await gate.update(ctx, "expense_claims", sams.id, { status: "Approved", approver: ctx.actor.id });
  await assert.rejects(gate.update(sam, "expense_claims", sams.id, { status: "Submitted" }), deciding, "Sam taking it back");
  await gate.update(ctx, "expense_claims", sams.id, { status: "Paid" });
  await gate.update(sam, "expense_claims", sams.id, { notes: "Receipts attached" });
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
// never a bot or a job (D-66, amended 2026-12-02).
test("on Expense claims an approved or paid claim's items change only by an owner or admin", async (context) => {
  const { cleanup, knex, home, ctx, takeUpdate } = await oldTemplateApp(context, { key: "expenses", slug: "expenses-settled-items", before: BEFORE });
  assert.deepEqual(await takeUpdate(), { updated: true, forked: false });
  const { gate } = home.apps;
  const sam = await memberIn(home, knex, cleanup, "Sam");
  const bot = { ...ctx, actor: { type: "bot", id: "7", name: "Tally" } };
  const refused = (message) => ({ statusCode: 400, code: "apps_rule_refused", message });
  const item = (claim, amount) => ({ claim: claim.id, spent_on: "2026-11-17", category: "Travel", description: "Train", amount });
  const lyon = await gate.create(sam, "expense_claims", { title: "Lyon", claimant: sam.actor.id, status: "Submitted" });
  const train = await gate.create(sam, "expense_items", item(lyon, 12800));
  const offsite = await gate.create(sam, "expense_claims", { title: "Offsite", claimant: sam.actor.id, status: "Draft" });
  const markers = await gate.create(sam, "expense_items", item(offsite, 2399));
  await gate.update(ctx, "expense_claims", lyon.id, { status: "Approved", approver: ctx.actor.id });
  const approved = refused("Lyon is approved: only an owner or admin of this home adds to it or changes what it claims.");
  await assert.rejects(gate.create(sam, "expense_items", item(lyon, 50000)), approved, "Sam adding an item");
  await assert.rejects(gate.update(sam, "expense_items", train.id, { amount: 99999 }), approved, "Sam raising an item");
  await assert.rejects(gate.update(sam, "expense_items", markers.id, { claim: lyon.id }), approved, "Sam moving an item in");
  await assert.rejects(gate.update(sam, "expense_items", train.id, { claim: offsite.id }), approved, "Sam moving an item out");
  await assert.rejects(gate.create(bot, "expense_items", item(lyon, 50000)), approved, "a bot adding an item");
  await gate.update(ctx, "expense_items", train.id, { amount: 12000 });
  await gate.update(ctx, "expense_claims", lyon.id, { status: "Paid" });
  const paid = refused("Lyon is paid: only an owner or admin of this home adds to it or changes what it claims.");
  await assert.rejects(gate.update(sam, "expense_items", train.id, { amount: 99999 }), paid, "Sam, once paid");
  await assert.rejects(gate.update(bot, "expense_items", train.id, { amount: 99999 }), paid, "a bot, once paid");
  await gate.create(ctx, "expense_items", item(lyon, 800));
  // A claim still being drafted takes the claimant's changes.
  await gate.update(sam, "expense_items", markers.id, { amount: 2500 });
  await gate.create(sam, "expense_items", item(offsite, 1200));
  assert.equal((await gate.read(ctx, "expense_items")).records.length, 4);
});
