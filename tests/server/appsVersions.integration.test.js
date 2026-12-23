import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Apps and versions (D-35): drafts are checked and stored by ids, published by a person, kept and
// restorable; a renamed field shows its new name in every version without touching the app.

test("an app's versions: drafts, publishing, restore and pins, each in turn on one app", async (context) => {
  const { knex, apps: capability, userId, workspaceId, options } = await appsHome(context, { slug: "apps-ver" });
  const { registry, apps } = capability;
  const builder = { type: "bot", id: "1", name: "Builder" };
  const person = { type: "person", id: String(userId), name: "Owner" };

  const contacts = await registry.createTable(builder, { key: "clients", fields: [{ key: "name", type: "text" }, { key: "phone", type: "phone" }] }, options);
  const definition = (column) => ({
    home: "list",
    screens: { list: { data: { all: { from: "clients", sort: "name" } }, content: [{ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Phone", value: `=row.${column}` }], empty: "Nothing here yet." }] } }
  });
  // The subtests are one app's life in turn: each names what it needs from the ones before, so a filtered run or an
  // earlier failure says so rather than failing for another reason.
  let crm = null;
  let crmTwo = null;
  let first = null;
  const after = (value, step) => assert.ok(value, `needs the earlier subtest: ${step}`);

  await context.test("an app's address is its name's, a second of the same name numbered", async () => {
    crm = await apps.createApp(builder, { name: "Our CRM!", icon: "person" }, options);
    assert.equal(crm.slug, "our-crm");
    crmTwo = await apps.createApp(builder, { name: "Our CRM" }, options);
    assert.equal(crmTwo.slug, "our-crm-2");
  });

  await context.test("a broken draft is refused, saying why, and nothing is stored", async () => {
    after(crm, "an app's address is its name's");
    const refused = await apps.saveDraft(builder, "our-crm", definition("fone"), "First try", options);
    assert.deepEqual(refused.errors, [{ path: "screens.list.content[0].columns[1].value", message: 'clients has no field "fone". Did you mean "phone"?' }]);
    assert.equal((await apps.get("our-crm", {}, options)).version, null);
  });

  await context.test("a good draft is stored by ids, and the live app stays empty until a person publishes it, once", async () => {
    after(crm, "an app's address is its name's");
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
    after(first, "a good draft is stored by ids");
    await registry.renameField(person, contacts.fields[1].id, { key: "mobile" }, options);
    const live = await apps.get("our-crm", {}, options);
    assert.equal(live.definition.screens.list.content[0].columns[1].value, "=row.mobile");
    assert.equal(live.version.number, 1);
  });

  await context.test("restoring an earlier version makes it the next, live", async () => {
    after(first, "a good draft is stored by ids");
    await apps.saveDraft(builder, "our-crm", { ...definition("mobile"), screens: { list: { ...definition("mobile").screens.list, content: [{ type: "text", value: "Empty" }] } } }, "Simpler", options);
    await apps.publish(person, "our-crm", {}, options);
    const restored = await apps.restore(person, "our-crm", first.versionId, {}, options);
    assert.equal(restored.number, 3);
    const { versions: history } = await apps.versions("our-crm", {}, options);
    assert.deepEqual(history.map((version) => [version.number, version.kind, version.live]), [[3, "restore", true], [2, "builder", false], [1, "builder", false]]);
    assert.equal((await apps.get("our-crm", {}, options)).definition.screens.list.content[0].type, "table");
  });

  await context.test("the home's Activity has each app made and each version published", async () => {
    after(crmTwo, "an app's address is its name's");
    const appEvents = await knex("audit_events").where({ workspace_id: workspaceId, action: "app" }).orderBy("id");
    assert.deepEqual(appEvents.map(({ via, changes }) => [via.appId, changes]), [
      [crm.id, { createdApp: { slug: "our-crm", name: "Our CRM!" } }],
      [crmTwo.id, { createdApp: { slug: "our-crm-2", name: "Our CRM" } }],
      [crm.id, { publishedVersion: { number: 1, kind: "builder", summary: "Contacts list" } }],
      [crm.id, { publishedVersion: { number: 2, kind: "builder", summary: "Simpler" } }],
      [crm.id, { publishedVersion: { number: 3, kind: "restore", summary: "Restored version 1" } }]
    ]);
  });

  await context.test("pins are only real apps of this home, each once", async () => {
    after(crm, "an app's address is its name's");
    assert.deepEqual(await apps.setPins([crm.id, "a_nope", crm.id], options), [crm.id]);
    assert.deepEqual((await apps.list({}, options)).pins, [crm.id]);
  });

  await context.test("a person pins at most 8 apps, the first 8 asked for", async () => {
    after(crm, "an app's address is its name's");
    const more = [];
    for (let index = 0; index < 8; index += 1) more.push((await apps.createApp(builder, { name: `Pinned ${index}` }, options)).id);
    const asked = [crm.id, ...more];
    assert.deepEqual(await apps.setPins(asked, options), asked.slice(0, 8));
    assert.deepEqual((await apps.list({}, options)).pins, asked.slice(0, 8));
  });
});
