import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";

// The data gate's batch calls (createMany, updateMany, markObsoleteMany; manyRecords.js, D-223) keep the rules a single
// create, update or markObsolete keeps: never a public app's visitor's; on a draft's practice copy (D-71) each change is
// noted for the call and nothing reaches the audit trail; a unique value (D-140) held by one record at most once the
// changes are in; and on a personal table (D-145) another person's record isn't there. On the test database.

const UNIQUE_TAKEN = {
  statusCode: 409,
  code: "apps_value_unique_taken",
  message: "Email: another record already has that, and each record's must be different."
};
const NOT_FOUND = { statusCode: 404, code: "apps_record_not_found", message: "That record doesn't exist." };

/** A home with a contacts table (a name and a unique email), the gate's parts and the member's ctx. */
async function contactsHome(context, slug) {
  const home = await appsHome(context, { slug });
  const parts = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const contacts = await parts.registry.createTable(person, {
    key: "contacts",
    fields: [{ key: "name", type: "text" }, { key: "email", type: "email", unique: true }]
  }, home.options);
  const idOf = (key) => contacts.fields.find((field) => field.key === key).id;
  const ctx = home.ctx(person);
  /** Each record's email as it's stored, by the records' order. */
  const emails = async (records) => Promise.all(records.map(async (record) => (await parts.gate.get(ctx, "contacts", record.id))[idOf("email")]));
  return { home, ...parts, person, contacts, idOf, ctx, emails };
}

test("a public app's visitor makes, changes and puts away no records at once", async (context) => {
  const { gate, ctx, idOf } = await contactsHome(context, "apps-many-visitor");
  const ana = await gate.create(ctx, "contacts", { name: "Ana", email: "ana@example.test" });
  const visitor = { ...ctx, visitor: { signedIn: false }, access: {} };
  const refused = { statusCode: 403, code: "apps_visitor_forbidden", message: "Visitors can't do that." };
  const live = async () => (await gate.read(ctx, "contacts")).records.map((record) => record.id);

  await context.test("createMany refuses a visitor, and makes nothing", async () => {
    await assert.rejects(gate.createMany(visitor, "contacts", [{ name: "Vic", email: "vic@example.test" }]), refused);
    assert.deepEqual(await live(), [ana.id]);
  });

  await context.test("updateMany refuses a visitor, and changes nothing", async () => {
    await assert.rejects(gate.updateMany(visitor, "contacts", [{ id: ana.id, values: { name: "Changed" } }]), refused);
    assert.equal((await gate.get(ctx, "contacts", ana.id))[idOf("name")], "Ana");
  });

  await context.test("markObsoleteMany refuses a visitor, and puts nothing away", async () => {
    await assert.rejects(gate.markObsoleteMany(visitor, "contacts", [ana.id]), refused);
    assert.deepEqual(await live(), [ana.id]);
  });
});

test("on a draft's practice copy, the batch calls note each change for the call and write no audit entry", async (context) => {
  const cleanup = cleanupStack(context);
  const { home, gate, practices, registry, contacts, idOf, ctx } = await contactsHome(cleanup, "apps-many-practice");
  const copy = practices.forTest(await registry.loadTables(home.options), home.options);
  cleanup.after(() => copy.drop());
  const audits = async () => Number((await home.knex("audit_events").where({ workspace_id: home.workspaceId }).count({ n: "*" }).first()).n);
  const before = await audits();
  const [name, email] = [idOf("name"), idOf("email")];

  const making = copy.practice();
  const made = await gate.createMany({ ...ctx, practice: making }, "contacts", [
    { name: "Ana", email: "ana@example.test" },
    { name: "Ben", email: "ben@example.test" }
  ]);
  assert.deepEqual(making.changes, [
    { table: contacts.id, id: made[0].id, action: "create", changes: { [name]: [null, "Ana"], [email]: [null, "ana@example.test"] } },
    { table: contacts.id, id: made[1].id, action: "create", changes: { [name]: [null, "Ben"], [email]: [null, "ben@example.test"] } }
  ], "createMany");

  const changing = copy.practice();
  await gate.updateMany({ ...ctx, practice: changing }, "contacts", [
    { id: made[0].id, values: { name: "Ana Ruiz" } },
    { id: made[1].id, values: { name: "Ben Okafor" } }
  ]);
  assert.deepEqual(changing.changes, [
    { table: contacts.id, id: made[0].id, action: "update", changes: { [name]: ["Ana", "Ana Ruiz"] } },
    { table: contacts.id, id: made[1].id, action: "update", changes: { [name]: ["Ben", "Ben Okafor"] } }
  ], "updateMany");

  const puttingAway = copy.practice();
  await gate.markObsoleteMany({ ...ctx, practice: puttingAway }, "contacts", [made[0].id, made[1].id]);
  assert.deepEqual(puttingAway.changes, [
    { table: contacts.id, id: made[0].id, action: "obsolete", changes: {} },
    { table: contacts.id, id: made[1].id, action: "obsolete", changes: {} }
  ], "markObsoleteMany");

  assert.equal(await audits(), before, "no audit entry for a practice copy's changes");
  assert.deepEqual((await gate.read(ctx, "contacts")).records, [], "the live table has none of them");
});

test("a unique value in updateMany", async (context) => {
  const { gate, ctx, emails } = await contactsHome(context, "apps-many-unique");
  const pair = (first, second) => gate.createMany(ctx, "contacts", [{ name: "A", email: first }, { name: "B", email: second }]);

  await context.test("two records swap their values in one call", async () => {
    const [a, b] = await pair("a1@example.test", "b1@example.test");
    await gate.updateMany(ctx, "contacts", [{ id: a.id, values: { email: "b1@example.test" } }, { id: b.id, values: { email: "a1@example.test" } }]);
    assert.deepEqual(await emails([a, b]), ["b1@example.test", "a1@example.test"]);
  });

  await context.test("two records taking one value in one call are refused, and neither changes", async () => {
    const [a, b] = await pair("a2@example.test", "b2@example.test");
    await assert.rejects(
      gate.updateMany(ctx, "contacts", [{ id: a.id, values: { email: "c2@example.test" } }, { id: b.id, values: { email: "c2@example.test" } }]),
      UNIQUE_TAKEN
    );
    assert.deepEqual(await emails([a, b]), ["a2@example.test", "b2@example.test"]);
  });

  await context.test("a record restating its own value keeps it, and another record taking it in the same call is refused", async () => {
    const [a, b] = await pair("a3@example.test", "b3@example.test");
    await assert.rejects(
      gate.updateMany(ctx, "contacts", [{ id: a.id, values: { email: "a3@example.test" } }, { id: b.id, values: { email: "a3@example.test" } }]),
      UNIQUE_TAKEN
    );
    assert.deepEqual(await emails([a, b]), ["a3@example.test", "b3@example.test"]);
  });
});

test("on a personal table, another person's record isn't there to the batch calls", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug: "apps-many-personal" });
  const ben = String((await home.knex("users").orderBy("id").offset(1).first()).id);
  await home.knex("workspace_memberships").insert([
    { workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" },
    { workspace_id: home.workspaceId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const { registry, gate } = appsParts(home);
  const annCtx = { options: home.options, actor: { type: "person", id: home.userId, name: "Ann" }, via: { kind: "data" } };
  const benCtx = { options: home.memberOptions(ben, home.workspace), actor: { type: "person", id: ben, name: "Ben" }, via: { kind: "data" } };
  const scores = await registry.createTable(annCtx.actor, { key: "scores", personal: true, fields: [{ key: "game", type: "text" }] }, home.options);
  const game = scores.fields.find((field) => field.key === "game").id;
  const chess = await gate.create(annCtx, "scores", { game: "Chess" });
  const annRecord = async () => {
    const record = await gate.get(annCtx, "scores", chess.id, { includeObsolete: true });
    return { game: record[game], obsolete: record.obsolete };
  };

  await context.test("updateMany of another person's record is refused as not found, and the record is unchanged", async () => {
    await assert.rejects(gate.updateMany(benCtx, "scores", [{ id: chess.id, values: { game: "Go" } }]), NOT_FOUND);
    assert.deepEqual(await annRecord(), { game: "Chess", obsolete: false });
  });

  await context.test("markObsoleteMany of another person's record is refused as not found, and the record stays live", async () => {
    await assert.rejects(gate.markObsoleteMany(benCtx, "scores", [chess.id]), NOT_FOUND);
    assert.deepEqual(await annRecord(), { game: "Chess", obsolete: false });
  });
});
