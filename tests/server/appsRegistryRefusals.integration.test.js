import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";

// What the registry refuses when a home's tables and fields are made or changed (D-35, D-138, D-140, D-145): each
// refusal's status, code and the sentence the person (or the Builder) reads. On the test database.

test("the registry's refusals", async (context) => {
  const home = await appsHome(context, { slug: "apps-registry-refusals" });
  const { registry } = appsParts(home);
  const { options } = home;
  const person = { type: "person", id: home.userId, name: "Pat" };
  const clients = await registry.createTable(person, { key: "clients", fields: [{ key: "name", type: "text" }, { key: "email", type: "email" }] }, options);

  await context.test("a field of a type the registry hasn't got", async () => {
    await assert.rejects(registry.addField(person, "clients", { key: "glow", type: "hologram" }, options), {
      statusCode: 400,
      code: "apps_field_type_unknown",
      message: 'Field type "hologram" isn\'t one of: text, email, phone, choice, link, number, money, date, yesno, person, url, longtext, tags, datetime, file, image, sequence, address, colour, rating, duration, time, lookup.'
    });
  });

  await context.test("a required roll-up", async () => {
    await registry.createTable(person, { key: "orders", fields: [{ key: "amount", type: "money" }, { key: "client", type: "link", target: "clients" }] }, options);
    await assert.rejects(registry.addField(person, "clients", { key: "orders_needed", type: "number", required: true, rollup: { from: "orders", link: "client", measure: "count" } }, options), {
      statusCode: 400,
      code: "apps_rollup_required",
      message: "A roll-up can't be required: nobody fills it in."
    });
  });

  await context.test("a roll-up with a formula", async () => {
    await assert.rejects(registry.addField(person, "clients", { key: "orders_count", type: "number", formula: "=1", rollup: { from: "orders", link: "client", measure: "count" } }, options), {
      statusCode: 400,
      code: "apps_rollup_formula",
      message: "A field is calculated or a roll-up, not both."
    });
  });

  await context.test("a roll-up adding up a roll-up of this table's own records", async () => {
    // Tasks and projects link both ways: a project's count of the tasks linking to it can't be summed back onto the tasks.
    await registry.createTable(person, { key: "tasks", fields: [{ key: "title", type: "text" }] }, options);
    await registry.createTable(person, { key: "projects", fields: [{ key: "title", type: "text" }, { key: "task", type: "link", target: "tasks" }] }, options);
    await registry.addField(person, "tasks", { key: "project", type: "link", target: "projects" }, options);
    await registry.addField(person, "projects", { key: "tasks_count", type: "number", rollup: { from: "tasks", link: "project", measure: "count" } }, options);
    await assert.rejects(registry.addField(person, "tasks", { key: "work", type: "number", rollup: { from: "projects", link: "task", measure: "sum", field: "tasks_count" } }, options), {
      statusCode: 400,
      code: "apps_rollup_invalid",
      message: "A roll-up can't add up tasks_count: it adds up this table's records."
    });
  });

  await context.test("a new table naming one field twice", async () => {
    await assert.rejects(registry.createTable(person, { key: "notes", fields: [{ key: "text", type: "text" }, { key: "Text", type: "longtext" }] }, options), {
      statusCode: 400,
      code: "apps_field_key_repeated",
      message: 'Field "text" appears twice.'
    });
  });

  await context.test("a personal table with a field of its own called whose", async () => {
    await assert.rejects(registry.createTable(person, { key: "diary", personal: true, fields: [{ key: "whose", type: "text" }] }, options), {
      statusCode: 400,
      code: "apps_personal_owner_key",
      message: '"whose" is the field a personal table keeps whose each record is: name yours otherwise.'
    });
  });

  await context.test("a field added to an obsolete table", async () => {
    const archive = await registry.createTable(person, { key: "archive", fields: [{ key: "title", type: "text" }] }, options);
    // Nothing in the product marks a table obsolete yet (D-35 keeps them): its row is marked as such a change would.
    await home.knex("app_tables").where({ id: archive.id }).update({ obsolete_at: new Date() });
    await assert.rejects(registry.addField(person, archive.id, { key: "year", type: "number" }, options), {
      statusCode: 409,
      code: "apps_table_obsolete",
      message: 'Table "archive" is obsolete.'
    });
  });

  await context.test("a field of an obsolete table renamed", async () => {
    const old = await registry.createTable(person, { key: "old_notes", fields: [{ key: "title", type: "text" }] }, options);
    await home.knex("app_tables").where({ id: old.id }).update({ obsolete_at: new Date() });
    await assert.rejects(registry.renameField(person, old.fields[0].id, { key: "heading" }, options), {
      statusCode: 404,
      code: "apps_field_not_found",
      message: "No such field."
    });
  });

  await context.test("a field of an obsolete table given checks", async () => {
    const old = await registry.createTable(person, { key: "old_leads", fields: [{ key: "title", type: "text" }] }, options);
    await home.knex("app_tables").where({ id: old.id }).update({ obsolete_at: new Date() });
    await assert.rejects(registry.changeChecks(person, old.fields[0].id, { required: true }, options), {
      statusCode: 404,
      code: "apps_field_not_found",
      message: "No such field."
    });
  });

  await context.test("an obsolete field renamed", async () => {
    // As every other change to a field refuses one made obsolete (the Test pass, from the Review's readers).
    const notes = await registry.createTable(person, { key: "spent_notes", fields: [{ key: "title", type: "text" }, { key: "spare", type: "text" }] }, options);
    const spare = notes.fields.find((field) => field.key === "spare");
    await home.knex("app_fields").where({ id: spare.id }).update({ obsolete_at: new Date() });
    await assert.rejects(registry.renameField(person, spare.id, { label: "Kept" }, options), {
      statusCode: 404,
      code: "apps_field_not_found",
      message: "No such field."
    });
  });

  await context.test("a field added under a key the table has", async () => {
    await assert.rejects(registry.addField(person, "clients", { key: "Email", type: "text" }, options), {
      statusCode: 409,
      code: "apps_field_key_taken",
      message: 'Table "clients" already has a field "email".'
    });
  });

  await context.test("a field renamed to a key the table has", async () => {
    const name = clients.fields.find((field) => field.key === "name").id;
    await assert.rejects(registry.renameField(person, name, { key: "email" }, options), {
      statusCode: 409,
      code: "apps_field_rename_taken",
      message: 'That table already has a field "email".'
    });
  });

  await context.test("who may read or change a table, at a level there isn't", async () => {
    await assert.rejects(registry.chooseAccess(person, "clients", { read: "everyone", change: "admins" }, options), {
      statusCode: 400,
      code: "apps_table_access_invalid",
      message: "Who may read or change a table is one of: everyone, managers, people."
    });
  });

  await context.test("who may see a table, naming more than 100 people", async () => {
    const people = Array.from({ length: 101 }, (_, index) => String(index + 1));
    await assert.rejects(registry.chooseAccess(person, "clients", { read: "people", change: "people", people }, options), {
      statusCode: 400,
      code: "apps_table_access_people_too_many",
      message: "Name at most 100 people who may see or change a table."
    });
    assert.equal((await registry.loadTables(options)).find((table) => table.key === "clients").access, null, "its access is as it was");
  });
});
