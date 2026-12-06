import assert from "node:assert/strict";
import test from "node:test";
import { viewsFixture } from "../support/viewsFixture.mjs";

// Restoring a view an app shows (views.js restore, D-55) reads the version first, to keep the app's settings: a version
// id that isn't a number names none, and is refused as an app's restore refuses it, never handed to the database.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("restoring a shared view's version that isn't a number is refused as no such published version", async (context) => {
  const f = await viewsFixture(context);
  await f.registry.createTable(f.bot, { key: "deals", fields: [{ key: "name", type: "text" }, { key: "stage", type: "text" }] }, f.options);
  const definition = { data: { all: { from: "deals" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Deal", value: "=row.name" }] }] };
  const { view } = await f.views.save(f.ctx, { title: "Deals", definition: { ...definition, params: { stage: {} } } }, { userId: f.maker });
  const crm = await f.apps.createApp(f.ctx.actor, { name: "CRM" }, f.options);
  const shown = { home: "main", screens: { main: { params: { id: {} }, content: [{ type: "view", view: view.key, params: { stage: "=params.id" } }] } } };
  assert.deepEqual((await f.apps.saveDraft(f.ctx.actor, crm.slug, shown, "", f.options)).errors, []);
  for (const versionId of ["latest", undefined]) {
    await assert.rejects(f.views.restore(f.ctx.actor, view.key, versionId, f.options), {
      statusCode: 404,
      message: "No such published version.",
      code: "apps_version_not_found"
    });
  }
});
