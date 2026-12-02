import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createWebAccess } from "../../packages/apps/src/server/webAccess.js";

// A save given its transaction explicitly (a button's grouped steps, an import's changes) runs its table's rules in that
// transaction too (D-200), so a rule reads what earlier steps of the same save wrote, before it commits.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a rule on a save given its transaction reads the records written earlier in it, for a new record and a change", async (context) => {
  const home = await appsHome(context, { slug: "apps-rule-tx" });
  const { userId, options, notices } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    beforeSave: (...args) => scripts.beforeSave(...args),
    beforeSaveEach: (...args) => scripts.beforeSaveEach(...args)
  });
  const web = createWebAccess({ resources, env: { MERCBOT_VAULT_KEY: randomBytes(32).toString("base64") } });
  scripts = createScripts({ roleOf, resources, repository, systemContext, notices, registry, gate, apps, env: testServerEnv({ APP_ENV: "test" }), web });
  context.after(async () => {
    await scripts.close();
  });
  const person = { type: "person", id: String(userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "app" });
  await registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text", required: true }] }, options);
  const deals = await registry.createTable(person, {
    key: "deals",
    fields: [{ key: "title", type: "text", required: true }, { key: "contact", type: "link", target: "contacts" }, { key: "who", type: "text" }]
  }, options);
  const id = (key) => deals.fields.find((field) => field.key === key).id;
  await apps.createApp(person, { name: "Sales" }, options);
  const saved = await scripts.save(person, "sales", {
    key: "deal_contact",
    kind: "rule",
    summary: "Names each deal's contact",
    settings: { table: "deals" },
    code: `async function main({ record }) {
      const contact = record.contact ? await records.get("contacts", record.contact) : null;
      return { set: { who: contact ? contact.name : "nobody" } };
    }`,
    tests: [{ name: "names", input: { action: "create", record: { title: "A", contact: "1" }, previous: null }, records: { contacts: [{ id: "1", name: "Ana" }] }, expect: { set: { who: "Ana" } } }]
  }, options);
  assert.deepEqual(saved.errors, []);
  await apps.publish(person, "sales", {}, options);

  const { made, changed } = await gate.withTransaction(ctx, async (txOptions) => {
    const ben = await gate.create(ctx, "contacts", { name: "Ben" }, { txOptions });
    const deal = await gate.create(ctx, "deals", { title: "First", contact: ben.id }, { txOptions });
    const cleo = await gate.create(ctx, "contacts", { name: "Cleo" }, { txOptions });
    return { made: deal, changed: await gate.update(ctx, "deals", deal.id, { contact: cleo.id }, { txOptions }) };
  });
  assert.equal(made[id("who")], "Ben", "a new record's rule read the contact written before it in the same save");
  assert.equal(changed[id("who")], "Cleo", "a change's rule did too");
});
