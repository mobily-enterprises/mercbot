import assert from "node:assert/strict";
import test from "node:test";
import { Environment } from "@marcbachmann/cel-js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds } from "../../packages/apps/src/shared/definitions.js";
import { appsHome } from "../support/appsHome.mjs";

// What a draft save works out once (the speed pass): its definition's names become ids once, in the save check, which
// the save stores, not again after it (about 8 ms on Learn to program). Counted as the formulas the conversion's own
// parser reads (definitions.js: rewriteFormula, and fieldsIn and callsIn for the check): a save reads as many as its
// check does, which converts the definition once, where it read one conversion's more (339 on Learn) after it.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a draft save turns its definition's names into ids once", async (context) => {
  const home = await appsHome(context, { slug: "save-conversions" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { apps, registry } = home.apps;
  const { app, errors } = await home.apps.installTemplate(ctx, "learn_to_program", {});
  assert.deepEqual(errors, []);
  const named = (await apps.get(app.slug, { version: "draft" }, home.options)).definition;
  const tables = await registry.loadTables(home.options);

  const parse = context.mock.method(Environment.prototype, "parse");
  // The conversion's parser: the one a definition's formula is read by when its names become ids.
  toIds({ home: "a", screens: { a: { title: "=params.probe" } } }, tables);
  const parser = parse.mock.calls.at(-1).this;
  const conversionReads = () => parse.mock.calls.filter((call) => call.this === parser).length;

  const readsDuring = async (work) => {
    const start = conversionReads();
    await work();
    return conversionReads() - start;
  };
  const oneConversion = await readsDuring(() => toIds(named, tables));
  const checking = await readsDuring(() => assert.deepEqual(checkApp(named, tables), []));
  const saving = await readsDuring(async () => assert.deepEqual((await apps.saveDraft(ctx.actor, app.slug, named, "again", home.options, { fromTemplate: true })).errors, []));
  context.diagnostic(`formulas read: one conversion ${oneConversion}, the check ${checking}, the save ${saving}`);
  assert.equal(saving, checking, "a save converts the definition no more than its check does");
  parse.mock.restore();
  assert.deepEqual((await apps.get(app.slug, { version: "draft" }, home.options)).definition, named, "and it's saved as it was given");
});
