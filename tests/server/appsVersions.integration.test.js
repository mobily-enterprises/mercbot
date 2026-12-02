import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Apps and versions (D-35): drafts are checked and stored by ids, published by a person, kept and
// restorable; a renamed field shows its new name in every version without touching the app.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("an app's versions: drafts, publishing, restore and pins, each in turn on one app", async (context) => {
  const { knex, apps: capability, userId, workspaceId, options } = await appsHome(context, { slug: "apps-ver" });
  const { registry, apps } = capability;
  const builder = { type: "bot", id: "1", name: "Builder" };
  const person = { type: "person", id: String(userId), name: "Owner" };

  const contacts = await registry.createTable(builder, { key: "contacts", fields: [{ key: "name", type: "text" }, { key: "phone", type: "phone" }] }, options);
  const definition = (column) => ({
    home: "list",
    screens: { list: { data: { all: { from: "contacts", sort: "name" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Phone", value: `=row.${column}` }], empty: "Nothing here yet." }] } }
  });
  let crm = null;
  let first = null;

  await context.test("an app's address is its name's, a second of the same name numbered", async () => {
    crm = await apps.createApp(builder, { name: "Our CRM!", icon: "person" }, options);
    assert.equal(crm.slug, "our-crm");
    assert.equal((await apps.createApp(builder, { name: "Our CRM" }, options)).slug, "our-crm-2");
  });

  await context.test("a broken draft is refused, saying why, and nothing is stored", async () => {
    const refused = await apps.saveDraft(builder, "our-crm", definition("fone"), "First try", options);
    assert.deepEqual(refused.errors, [{ path: "screens.list.content[0].columns[1].value", message: 'contacts has no field "fone". Did you mean "phone"?' }]);
    assert.equal((await apps.get("our-crm", {}, options)).version, null);
  });

  await context.test("a good draft is stored by ids, and the live app stays empty until a person publishes it, once", async () => {
    const saved = await apps.saveDraft(builder, "our-crm", definition("phone"), "Contacts list", options);
    assert.deepEqual(saved.errors, []);
    const stored = await knex("app_versions").where({ id: saved.draftVersionId }).first();
    assert.equal(stored.definition.screens.list.content[0].columns[1].value, `=row.${contacts.fields[1].id}`);
    assert.equal((await apps.get("our-crm", {}, options)).definition, null);
    assert.equal((await apps.get("our-crm", { version: "draft" }, options)).version.draft, true);
    first = await apps.publish(person, "our-crm", {}, options);
    assert.equal(first.number, 1);
    await assert.rejects(apps.publish(person, "our-crm", {}, options), { message: "There is no draft to publish.", code: "apps_draft_missing" });
  });

  await context.test("a renamed field shows its new name in every version, without a new version", async () => {
    await registry.renameField(person, contacts.fields[1].id, { key: "mobile" }, options);
    const live = await apps.get("our-crm", {}, options);
    assert.equal(live.definition.screens.list.content[0].columns[1].value, "=row.mobile");
    assert.equal(live.version.number, 1);
  });

  await context.test("restoring an earlier version makes it the next, live", async () => {
    await apps.saveDraft(builder, "our-crm", { ...definition("mobile"), screens: { list: { ...definition("mobile").screens.list, content: [{ type: "text", value: "Empty" }] } } }, "Simpler", options);
    await apps.publish(person, "our-crm", {}, options);
    const restored = await apps.restore(person, "our-crm", first.versionId, {}, options);
    assert.equal(restored.number, 3);
    const { versions: history } = await apps.versions("our-crm", {}, options);
    assert.deepEqual(history.map((version) => [version.number, version.kind, version.live]), [[3, "restore", true], [2, "builder", false], [1, "builder", false]]);
    assert.equal((await apps.get("our-crm", {}, options)).definition.screens.list.content[0].type, "table");
  });

  await context.test("the home's Activity has each app made and each version published", async () => {
    const appEvents = await knex("audit_events").where({ workspace_id: workspaceId, action: "app" }).orderBy("id");
    assert.equal(appEvents.length, 2 + 3, "two apps created, three versions published");
  });

  await context.test("pins are only real apps of this home, each once", async () => {
    assert.deepEqual(await apps.setPins([crm.id, "a_nope", crm.id], options), [crm.id]);
    assert.deepEqual((await apps.list({}, options)).pins, [crm.id]);
  });

  await context.test("a person pins at most 8 apps, the first 8 asked for", async () => {
    const more = [];
    for (let index = 0; index < 8; index += 1) more.push((await apps.createApp(builder, { name: `Pinned ${index}` }, options)).id);
    const asked = [crm.id, ...more];
    assert.deepEqual(await apps.setPins(asked, options), asked.slice(0, 8));
    assert.deepEqual((await apps.list({}, options)).pins, asked.slice(0, 8));
  });
});
