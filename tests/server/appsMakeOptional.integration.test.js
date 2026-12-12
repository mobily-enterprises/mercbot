import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// A template's upgrade may relax a check, never add one (D-169 amended, 2026-12-12): its `optional` step makes a field
// its new version no longer requires optional (the registry's makeOptional, dataUpgrades.js optional). The field keeps
// its other checks, the change is audited as a change of its checks, a field already optional stays as it is, and only a
// live field of the table the step names is changed. On the test database, through the data gate's upgrade.

const CODE_CHECKS = { pattern: "[A-Z]{3}", patternMessage: "three capital letters" };
const NO_SUCH_FIELD = { statusCode: 404, code: "apps_field_not_found", message: "No such field." };

test("an upgrade's optional step makes a required field optional", async (context) => {
  const home = await appsHome(context, { slug: "apps-make-optional" });
  const { resources, registry, gate, apps } = appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const members = await registry.createTable(person, {
    key: "members",
    fields: [{ key: "name", type: "text" }, { key: "code", type: "text", required: true, ...CODE_CHECKS }]
  }, home.options);
  const teams = await registry.createTable(person, { key: "teams", fields: [{ key: "code", type: "text", required: true }] }, home.options);
  const codeOf = (table) => table.fields.find((field) => field.key === "code").id;
  /** A field's options as the registry has them now, a removed field's too. */
  const optionsOf = async (fieldId) => (await registry.loadTables(home.options)).flatMap((table) => table.fields).find((field) => field.id === fieldId).options;
  const relaxed = () => gate.upgrade(ctx, [{ optional: { table: "members", field: "code" } }]);
  const checksChanges = async () => (await home.knex("audit_events").where({ workspace_id: home.workspaceId, action: "schema" }).orderBy("id"))
    .map((row) => row.changes.changedChecks)
    .filter(Boolean);
  /** The registry's makeOptional as an upgrade runs it, in a transaction of its own. */
  const makeOptional = (tableId, fieldId) => resources.appFields.withTransaction(home.options, (txOptions) => registry.makeOptional(person, tableId, fieldId, txOptions));

  await context.test("a required field made optional keeps its other checks", async () => {
    await assert.rejects(gate.create(ctx, "members", { name: "Ana" }), { statusCode: 400, code: "apps_field_required", message: "Code is required." });
    assert.deepEqual(await relaxed(), { steps: [{ optional: "Members: Code", relaxed: 1 }] });
    assert.deepEqual(await optionsOf(codeOf(members)), CODE_CHECKS);
    assert.equal((await gate.create(ctx, "members", { name: "Ana" }))[codeOf(members)], null, "a record without a code saves");
    await assert.rejects(gate.create(ctx, "members", { name: "Ben", code: "abc" }), {
      statusCode: 400,
      code: "apps_value_out_of_range",
      message: "Code: should be three capital letters."
    });
  });

  await context.test("the change is audited as a change of the field's checks", async () => {
    assert.deepEqual(await checksChanges(), [{ id: codeOf(members), key: "code", from: { required: true, ...CODE_CHECKS }, to: CODE_CHECKS }]);
  });

  await context.test("a field already optional stays as it is, and nothing is audited", async () => {
    assert.deepEqual(await relaxed(), { steps: [{ optional: "Members: Code", relaxed: 0 }] });
    assert.deepEqual(await optionsOf(codeOf(members)), CODE_CHECKS);
    assert.equal((await checksChanges()).length, 1);
  });

  await context.test("a field of another table is no such field, and stays required", async () => {
    await assert.rejects(makeOptional(members.id, codeOf(teams)), NO_SUCH_FIELD);
    assert.deepEqual(await optionsOf(codeOf(teams)), { required: true });
  });

  await context.test("a removed field is no such field, and stays as it was", async () => {
    const badge = await registry.addField(person, "members", { key: "badge", type: "text", required: true }, home.options);
    await apps.removeField(person, badge.id, home.options);
    await assert.rejects(makeOptional(members.id, badge.id), NO_SUCH_FIELD);
    assert.deepEqual(await optionsOf(badge.id), { required: true });
  });
});
