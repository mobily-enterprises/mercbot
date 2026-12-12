import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Ids that name something else (D-35): a record, table, field, app or version of another home is never found from this
// one, and one home's or table's ids never reach another app's or table's: an app restores only its own versions, and a
// record's history is that table's alone. What they name stays as it was.

const refusal = (error) => [error.statusCode, error.code];
const refusedInWords = (error) => ({ statusCode: error.statusCode, code: error.code, message: error.message });
const CONTACTS = { key: "contacts", fields: [{ key: "name", type: "text", required: true }] };
const DEALS = { key: "deals", fields: [{ key: "title", type: "text", required: true }, { key: "contact", type: "link", target: "contacts" }] };
const screenOf = (text) => ({ home: "main", screens: { main: { content: [{ type: "text", value: text }] } } });

/**
 * A home with Contacts and Deals, an app "CRM" published twice, and the apps' parts: `shared`'s, when given, as one
 * server's registry, gate and apps serve every home.
 */
async function homeWith(cleanup, knex, slug, shared = null) {
  const home = await appsHome(cleanup, { slug, knex });
  const parts = shared ?? appsParts(home);
  const person = { type: "person", id: home.userId, name: "Pat" };
  const contacts = await parts.registry.createTable(person, CONTACTS, home.options);
  const deals = await parts.registry.createTable(person, DEALS, home.options);
  const app = await parts.apps.createApp(person, { name: `CRM ${slug}` }, home.options);
  const published = [];
  for (const text of ["First", "Second"]) {
    assert.deepEqual((await parts.apps.saveDraft(person, app.slug, screenOf(text), text, home.options)).errors, []);
    published.push(await parts.apps.publish(person, app.slug, {}, home.options));
  }
  const ctx = { options: home.options, actor: person, via: { kind: "data" } };
  return { ...home, ...parts, parts, person, contacts, deals, app, published, ctx };
}

test("ids that name something else are refused", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const ours = await homeWith(cleanup, knex, "apps-ids-ours");
  // The same parts in both homes, as a server's one registry and gate serve every home.
  const theirs = await homeWith(cleanup, knex, "apps-ids-theirs", ours.parts);
  const ana = await theirs.gate.create(theirs.ctx, "contacts", { name: "Ana" });
  await theirs.gate.create(theirs.ctx, "deals", { title: "Big deal", contact: ana.id });
  const theirAudits = async () => Number((await knex("audit_events").where({ workspace_id: theirs.workspaceId }).count("* as n").first()).n);

  await context.test("another home's record is not found from this one, to read, change, put away, restore or link to", async () => {
    const before = await theirAudits();
    const { ctx, gate } = ours;
    assert.deepEqual(await gate.get(ctx, "contacts", ana.id).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.update(ctx, "contacts", ana.id, { name: "Taken" }).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.markObsolete(ctx, "contacts", ana.id).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.restore(ctx, "contacts", ana.id).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.updateMany(ctx, "contacts", [{ id: ana.id, values: { name: "Taken" } }]).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.markObsoleteMany(ctx, "contacts", [ana.id]).catch(refusal), [404, "apps_record_not_found"]);
    assert.deepEqual(await gate.changeRecords(ctx, "contacts", [{ id: ana.id, values: { [ours.contacts.fields[0].id]: "Taken" } }]), {
      changed: 0,
      obsolete: 0,
      checked: 0,
      errors: [{ row: 2, message: "That record doesn't exist." }]
    });
    assert.deepEqual(await gate.create(ctx, "deals", { title: "Mine", contact: ana.id }).catch(refusal), [400, "apps_link_value_missing"]);
    const [title, contact] = ours.deals.fields.map((field) => field.id);
    assert.deepEqual(await gate.importRecords(ctx, "deals", [{ [title]: "Mine", [contact]: ana.id }]), {
      imported: 0,
      errors: [{ row: 2, message: "Contact: that Contacts doesn't exist." }]
    });
    assert.deepEqual(await gate.history(ctx, "contacts", ana.id), { events: [], more: false });
    assert.deepEqual(await gate.related(ctx, "contacts", ana.id), []);
    assert.deepEqual((await gate.read(ctx, "deals")).records, [], "nothing of ours was made");
    const kept = await theirs.gate.get(theirs.ctx, "contacts", ana.id);
    assert.deepEqual([kept.name ?? kept[theirs.contacts.fields[0].id], kept.obsolete], ["Ana", false]);
    assert.equal(await theirAudits(), before, "their trail is as it was");
  });

  await context.test("another home's table, field, app and version are not found from this one, and stay as they were", async () => {
    const { ctx, gate, apps, registry, person, options } = ours;
    const theirName = theirs.contacts.fields[0].id;
    assert.deepEqual(await gate.read(ctx, theirs.contacts.id).catch(refusal), [404, "apps_table_not_found"]);
    assert.deepEqual(await apps.fieldImpact(theirName, options).catch(refusal), [404, "apps_field_not_found"]);
    assert.deepEqual(await apps.removeField(person, theirName, options).catch(refusal), [404, "apps_field_not_found"]);
    assert.deepEqual(await registry.renameField(person, theirName, { label: "Taken" }, options).catch(refusal), [404, "apps_field_not_found"]);
    assert.deepEqual(await registry.changeChecks(person, theirName, { unique: true }, options).catch(refusal), [404, "apps_field_not_found"]);
    assert.deepEqual(await registry.chooseAccess(person, theirs.contacts.id, { read: "managers", change: "managers" }, options).catch(refusal), [404, "apps_table_not_found"]);
    assert.deepEqual(await apps.find(theirs.app.id, options).catch(refusal), [404, "apps_app_not_found"]);
    assert.deepEqual(await apps.restore(person, ours.app.slug, theirs.published[0].versionId, {}, options).catch(refusal), [404, "apps_version_not_found"]);
    assert.deepEqual(await apps.setPins([theirs.app.id, ours.app.id], options), [ours.app.id], "their app isn't pinned here");
    const [theirTable] = (await theirs.registry.loadTables(theirs.options)).filter((table) => table.id === theirs.contacts.id);
    assert.deepEqual([theirTable.access ?? null, theirTable.fields[0].label, theirTable.fields[0].obsolete, theirTable.fields[0].options], [null, "Name", false, { required: true }]);
    assert.deepEqual((await theirs.apps.list({}, theirs.options)).pins, [], "their pins are as they were");
  });

  await context.test("an app restores only its own versions: another app's, in the same home, is no version of it", async () => {
    const { apps, person, options } = ours;
    const other = await apps.createApp(person, { name: "Other" }, options);
    assert.deepEqual((await apps.saveDraft(person, other.slug, screenOf("Other's"), "Other's", options)).errors, []);
    const otherVersion = await apps.publish(person, other.slug, {}, options);
    assert.deepEqual(await apps.restore(person, ours.app.slug, otherVersion.versionId, {}, options).catch(refusal), [404, "apps_version_not_found"]);
    const { version, definition } = await apps.get(ours.app.slug, {}, options);
    assert.deepEqual([version.number, definition.screens.main.content[0].value], [2, "Second"], "its live version is as it was");
  });

  await context.test("a record's history is its table's: asked under another table, it shows none of that record's changes", async () => {
    const { ctx, gate } = ours;
    const bo = await gate.create(ctx, "contacts", { name: "Bo" });
    await gate.update(ctx, "contacts", bo.id, { name: "Bo Ruiz" });
    assert.equal((await gate.history(ctx, "contacts", bo.id)).events.length, 2);
    assert.deepEqual(await gate.history(ctx, "deals", bo.id), { events: [], more: false });
  });

  await context.test("a page of history or Activity asked before something that isn't an entry is refused in words, never a server error", async () => {
    const { ctx, gate, apps, options } = ours;
    const bo = (await gate.read(ctx, "contacts")).records[0];
    for (const before of ["latest", "1; drop"]) {
      const change = { statusCode: 400, code: "apps_page_before_invalid", message: "That isn't a change to read before." };
      assert.deepEqual(await gate.history(ctx, "contacts", bo.id, { before }).catch(refusedInWords), change, `history before ${before}`);
      assert.deepEqual(await gate.activity(ctx, { before }).catch(refusedInWords), change, `Activity before ${before}`);
      assert.deepEqual(await apps.versions(ours.app.slug, { before }, options).catch(refusedInWords),
        { statusCode: 400, code: "apps_page_before_invalid", message: "That isn't a version to read before." }, `versions before ${before}`);
    }
  });
});
