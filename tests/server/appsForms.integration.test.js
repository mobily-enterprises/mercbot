import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Better forms (D-140), on the test database: a field's min, max, pattern and unique hold for every save (a single
// write, a change, an import), checks added to a field later, a unique one refused while two records share a value; a
// button's branch runs the steps its `when` picks; and a create form's button answers the record it made, with the file
// fields it shows, for the browser to put its files on.

test("a field's checks: min, max, pattern and unique", async (context) => {
  const home = await appsHome(context, { slug: "apps-checks" });
  const { registry, gate } = home.apps;
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, {
    key: "members",
    fields: [
      { key: "name", type: "text", required: true },
      { key: "email", type: "email", unique: true },
      { key: "postcode", type: "text", pattern: "[0-9]{4}", patternMessage: "a 4-digit postcode" },
      { key: "age", type: "number", min: 18, max: 120 },
      { key: "joined", type: "date" },
      { key: "badge", type: "text" }
    ]
  }, options);
  // A refusal as a person meets it: its code and the words they read.
  const refusal = async (work) => {
    const error = await work.catch((caught) => caught);
    return { code: error.code, message: error.message };
  };
  const outOfRange = (message) => ({ code: "apps_value_out_of_range", message });
  const taken = (label) => ({ code: "apps_value_unique_taken", message: `${label}: another record already has that, and each record's must be different.` });
  const badCheck = (message) => ({ code: "apps_field_check_invalid", message });
  const rowsAndWords = (imported) => imported.errors.map(({ row, message }) => ({ row, message }));
  // The members every check below starts from, made here so no check needs what another did.
  const ana = await gate.create(ctx, "members", { name: "Ana", email: "ana@example.com", postcode: "6000", age: 30 });
  const bo = await gate.create(ctx, "members", { name: "Bo", email: "bo@example.com" });
  const members = (await registry.loadTables(options)).find((table) => table.key === "members");

  await context.test("min, max, pattern and unique hold for a create, a change and an import", async () => {
    assert.deepEqual(await refusal(gate.create(ctx, "members", { name: "Bo", age: 12 })), outOfRange("Age: must be at least 18."), "too young");
    assert.deepEqual(await refusal(gate.create(ctx, "members", { name: "Bo", postcode: "60" })), outOfRange("Postcode: should be a 4-digit postcode."), "not a postcode, in the pattern's own words");
    assert.deepEqual(await refusal(gate.create(ctx, "members", { name: "Bo", email: "ANA@example.com" })), taken("Email"), "the same email, in capitals");
    await gate.update(ctx, "members", ana.id, { email: "ana@example.com", age: 31 });
    assert.deepEqual(await refusal(gate.update(ctx, "members", bo.id, { email: "Ana@Example.com" })), taken("Email"), "a change into a taken one");
    assert.deepEqual(await refusal(gate.update(ctx, "members", bo.id, { age: 121 })), outOfRange("Age: must be at most 120."));
    const id = (key) => members.fields.find((field) => field.key === key).id;
    const imported = await gate.importRecords(ctx, "members", [
      { [id("name")]: "Cy", [id("email")]: "cy@example.com" },
      { [id("name")]: "Cy again", [id("email")]: "CY@example.com" },
      { [id("name")]: "Di", [id("email")]: "bo@example.com" },
      { [id("name")]: "Ed", [id("age")]: "7" }
    ]);
    assert.deepEqual(rowsAndWords(imported), [
      { row: 3, message: "Email: another record already has that, and each record's must be different." },
      { row: 4, message: "Email: another record already has that, and each record's must be different." },
      { row: 5, message: "Age: must be at least 18." }
    ], "a repeat among the rows, a taken one, a value out of range");
  });

  // A name with a capital beyond A to Z: the database folds case its own way (a C locale folds only A to Z), so both
  // sides are folded there and an exact repeat is always caught, saved alone or imported.
  await context.test("unique folds a capital beyond A to Z, saved alone or imported", async () => {
    await registry.createTable(person, { key: "dishes", fields: [{ key: "name", type: "text", unique: true }] }, options);
    await gate.create(ctx, "dishes", { name: "Éclair" });
    assert.deepEqual(await refusal(gate.create(ctx, "dishes", { name: "Éclair" })), taken("Name"), "the same name again");
    assert.deepEqual(await refusal(gate.create(ctx, "dishes", { name: "ÉCLAIR" })), taken("Name"), "the same name in capitals");
    const dishName = (await registry.loadTables(options)).find((table) => table.key === "dishes").fields.find((field) => field.key === "name").id;
    assert.deepEqual(rowsAndWords(await gate.importRecords(ctx, "dishes", [{ [dishName]: "Éclair" }])),
      [{ row: 2, message: "Name: another record already has that, and each record's must be different." }], "imported again");
  });

  await context.test("checks added to a field later hold, and unique is refused while two records share a value", async () => {
    const badge = members.fields.find((field) => field.key === "badge");
    await gate.update(ctx, "members", bo.id, { badge: "gold" });
    await gate.update(ctx, "members", ana.id, { badge: "gold" });
    assert.deepEqual(await refusal(registry.changeChecks(person, badge.id, { unique: true }, options)),
      { code: "apps_field_unique_shared", message: "badge can't be unique yet: 2 records have \"gold\". Change them first." }, "two records share gold");
    await gate.update(ctx, "members", bo.id, { badge: "silver" });
    await registry.changeChecks(person, badge.id, { unique: true, pattern: "[a-z]+" }, options);
    assert.deepEqual(await refusal(gate.update(ctx, "members", bo.id, { badge: "gold" })), taken("Badge"), "unique now");
    await registry.changeChecks(person, badge.id, { unique: null }, options);
    await gate.update(ctx, "members", bo.id, { badge: "gold" });
    assert.deepEqual(await refusal(gate.update(ctx, "members", bo.id, { badge: "Gold1" })), outOfRange("Badge: isn't in the form this field takes."), "the pattern stayed");
    const joined = members.fields.find((field) => field.key === "joined");
    await registry.changeChecks(person, joined.id, { min: "2020-01-01" }, options);
    assert.deepEqual(await refusal(gate.update(ctx, "members", bo.id, { joined: "2019-12-31" })), outOfRange("Joined: must be at least 2020-01-01."));
  });

  // The records' keys are filled on the transaction's own connection (AnyAPI's declaration, D-140 amended 2026-12-17), so
  // the change never holds one connection while it waits for another, and the field is unique once its keys hold.
  await context.test("a field made unique has its records' keys filled in the transaction that makes it unique", async () => {
    const postcode = members.fields.find((field) => field.key === "postcode");
    const statements = [];
    const seen = (query) => statements.push({ sql: String(query.sql), tx: query.__knexTxId ?? null, connection: query.__knexUid });
    home.knex.on("query", seen);
    try {
      await registry.changeChecks(person, postcode.id, { unique: true }, options);
    } finally {
      home.knex.removeListener("query", seen);
    }
    const [keyed] = statements.filter((statement) => /^insert into "any_unique_keys"/u.test(statement.sql));
    const [written] = statements.filter((statement) => /^update "app_fields"/u.test(statement.sql));
    assert.notEqual(written.tx, null, "the field is changed in a transaction");
    assert.equal(keyed.connection, written.connection);
  });

  await context.test("a check that doesn't fit its field is refused", async () => {
    assert.deepEqual(await refusal(registry.addField(person, "members", { key: "nick", type: "text", min: 3 }, options)),
      badCheck("A text field can't have a min: only number, money, date, duration and time fields do."), "min on text");
    assert.deepEqual(await refusal(registry.addField(person, "members", { key: "code", type: "text", pattern: "(a+)+" }, options)),
      badCheck("A text field pattern: a repeated group can't itself repeat or have alternatives (it can take very long to check): write it without the outer repeat."), "a slow pattern");
    assert.deepEqual(await refusal(registry.addField(person, "members", { key: "vip", type: "yesno", unique: true }, options)),
      badCheck("A yesno field can't be unique: only text, email, phone, web address and number fields can."), "unique yes/no");
    assert.deepEqual(await refusal(registry.addField(person, "members", { key: "score", type: "number", min: 10, max: 5 }, options)),
      badCheck("A number field has its min above its max."), "min above max");
  });

  // Unique text is unique without case, as every save checks it: two records holding one word in different case already
  // share it, so the field isn't made unique, and neither record is left refusing every later save.
  await context.test("unique is refused while two records share a value in different case", async () => {
    await registry.createTable(person, { key: "teams", fields: [{ key: "name", type: "text" }, { key: "colour", type: "text" }] }, options);
    const owls = await gate.create(ctx, "teams", { name: "Owls" });
    await gate.create(ctx, "teams", { name: "owls" });
    const name = (await registry.loadTables(options)).find((table) => table.key === "teams").fields.find((field) => field.key === "name");
    assert.deepEqual(await refusal(registry.changeChecks(person, name.id, { unique: true }, options)),
      { code: "apps_field_unique_shared", message: "name can't be unique yet: 2 records have \"Owls\". Change them first." }, "Owls and owls");
    await gate.update(ctx, "teams", owls.id, { colour: "blue" });
  });

  await context.test("a calculated field takes no checks of its own", async () => {
    const doubled = await registry.addField(person, "members", { key: "doubled", type: "number", formula: "=age * 2.0" }, options);
    assert.deepEqual(await refusal(registry.changeChecks(person, doubled.id, { min: 1 }, options)),
      { code: "apps_field_checks_worked_out", message: "doubled is worked out, not typed in, so it has no checks." });
  });
});

test("a form's buttons: a draft's style, a branch's steps, and the record a create makes", async (context) => {
  const home = await appsHome(context, { slug: "apps-branch" });
  const { registry, apps, runtime } = home.apps;
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "orders", fields: [{ key: "item", type: "text" }, { key: "amount", type: "money" }, { key: "receipt", type: "image" }] }, options);
  await apps.createApp(person, { name: "Orders" }, options);
  const definition = {
    home: "add",
    screens: {
      add: {
        content: [{
          type: "form",
          table: "orders",
          fields: ["item", "amount", "receipt"],
          buttons: [{
            type: "button",
            label: "Save",
            confirm: "Add this order?",
            do: [
              { create: { table: "orders", values: "=form.values" } },
              { if: { when: "=form.amount > 10000.0", then: [{ notify: "=\"Big order: \" + form.item" }], else: [{ notify: "Thanks" }, { if: { when: "=form.item == \"\"", then: [{ notify: "No item?" }] } }] } }
            ]
          }]
        }]
      }
    }
  };
  // Every save, not only the Builder's, keeps an app's style off the platform's parts and on the theme's colours (D-179).
  await context.test("a draft's style is refused on the platform's parts and taken on its own", async () => {
    const styled = (style) => apps.saveDraft(person, "orders", { ...definition, style }, "styled", options);
    assert.deepEqual((await styled(".v-btn { border-radius: 999px }")).errors, [{
      path: "style (line 1)",
      message: "\".v-btn\" restyles one of the platform's parts: the platform draws its own parts (buttons, cards, chips, fields, lists, tables, progress bars), " +
        "the Material 3 way in every app and in dark mode: leave them be, and style only what's inside your own parts, by their classes (.x-…)."
    }]);
    assert.deepEqual((await styled(".x-note > span { color: rgb(var(--v-theme-primary)) }")).errors, []);
  });
  assert.deepEqual((await apps.saveDraft(person, "orders", definition, "v1", options)).errors, []);
  await apps.publish(person, "orders", {}, options);
  const appId = (await apps.find("orders", options)).id;
  const save = (values) => runtime.action(ctx, { slug: appId, version: "live", screen: "add", path: "content/0/buttons/0/do", values });

  let big = null;

  await context.test("a button's branch runs the steps its when picks, a branch inside a branch too", async () => {
    big = await save({ item: "Piano", amount: 250000 });
    assert.deepEqual(big.effects, [{ notify: "Big order: Piano" }]);
    assert.deepEqual((await save({ item: "Pen", amount: 300 })).effects, [{ notify: "Thanks" }]);
    assert.deepEqual((await save({ amount: 300 })).effects, [{ notify: "Thanks" }, { notify: "No item?" }], "a branch inside a branch");
  });

  await context.test("a create form's button answers the record it made and the file fields it shows", async () => {
    // The Piano's: a read with no sort answers the records in no set order.
    const item = (await registry.loadTables(options)).find((table) => table.key === "orders").fields.find((field) => field.key === "item").id;
    const order = (await home.apps.gate.read(ctx, "orders")).records.find((record) => record[item] === "Piano");
    assert.deepEqual(big.created, [{ table: "orders", id: order.id, files: ["receipt"] }], "the order it made, and its file fields for the browser");
  });
});
