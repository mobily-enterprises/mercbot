import assert from "node:assert/strict";
import test from "node:test";
import { celSchema, compileWhere, formulaRecord, planToIds, showValue, toCell } from "@local/apps/shared";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { addMember, ownerMember } from "../support/homeMembers.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A person or link field that holds several (D-334): a meeting's attendees, the contacts it is about. It keeps a list of
// members' or records' ids, each checked as a single one is and read back with its name or title; a filter finds the
// records whose list holds a value; formulas see the list of ids; a sheet names them by name, comma-separated; a
// record made before the field reads it as empty, and a field without `multiple` (every field saved before it) keeps
// its one value. Only a person, link, file or image field holds several, and no roll-up, lookup or one-to-one link goes
// through one.

/** A home with Kim and Lee, contacts, and meetings with a single organiser, on parts whose tables stay cached. */
async function meetings(context, slug, cleanup) {
  const home = await appsHome(cleanup, { slug });
  const { registry, gate } = appsParts(home, { context });
  await ownerMember(home);
  const kim = await addMember(home, cleanup, "Kim");
  const lee = await addMember(home, cleanup, "Lee");
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const { options } = home;
  await registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text" }] }, options);
  await registry.createTable(person, { key: "meetings", fields: [{ key: "title", type: "text" }, { key: "organiser", type: "person" }] }, options);
  const tableOf = async (key) => (await registry.loadTables(options)).find((entry) => entry.key === key);
  const idOf = async (table, key) => (await tableOf(table)).fields.find((field) => field.key === key).id;
  /** A record as read, its values by field key. */
  const byKeys = async (table, record) => Object.fromEntries((await tableOf(table)).fields.map((field) => [field.key, record[field.id]]));
  const read = async (id) => byKeys("meetings", await gate.get(ctx, "meetings", id));
  /** The several-holding fields, added once meetings already has records. */
  const addLists = async () => {
    await registry.addField(person, "meetings", { key: "attendees", type: "person", multiple: true }, options);
    await registry.addField(person, "meetings", { key: "about", type: "link", target: "contacts", multiple: true }, options);
  };
  return { ...home, registry, gate, person, ctx, kim, lee, tableOf, idOf, byKeys, read, addLists };
}

test("person and link fields that hold several", async (context) => {
  const cleanup = cleanupStack(context);
  const home = await meetings(context, "apps-multi-link", cleanup);
  const { registry, gate, ctx, person, options, kim, lee, read, tableOf, idOf, addLists } = home;
  const older = await gate.create(ctx, "meetings", { title: "Kick-off", organiser: kim });
  await addLists();
  const acme = await gate.create(ctx, "contacts", { name: "Acme" });
  const beta = await gate.create(ctx, "contacts", { name: "Beta" });
  const review = await gate.create(ctx, "meetings", { title: "Review", organiser: lee, attendees: [kim, lee, kim], about: [beta.id, acme.id] });

  await context.test("a person field with multiple keeps several members, each read back by name, once each in the order given", async () => {
    assert.deepEqual((await read(review.id)).attendees, [{ id: kim, label: "Kim" }, { id: lee, label: "Lee" }]);
  });

  await context.test("a link field with multiple keeps several records, each read back with its title", async () => {
    assert.deepEqual((await read(review.id)).about, [
      { id: beta.id, label: "Beta", obsolete: false, missing: false },
      { id: acme.id, label: "Acme", obsolete: false, missing: false }
    ]);
  });

  await context.test("the list is stored as the ids, and a change replaces it", async () => {
    await gate.update(ctx, "meetings", review.id, { attendees: [lee], about: [] });
    const stored = await gate.get(ctx, "meetings", review.id);
    const changed = await read(review.id);
    assert.deepEqual([changed.attendees, changed.about], [[{ id: lee, label: "Lee" }], null], "Lee alone; no contacts is empty");
    assert.equal(stored[await idOf("meetings", "about")], null);
    await gate.update(ctx, "meetings", review.id, { attendees: [kim, lee], about: [beta.id, acme.id] });
  });

  await context.test("someone outside the home, or a record that doesn't exist, is refused among the others", async () => {
    await assert.rejects(gate.update(ctx, "meetings", review.id, { attendees: [kim, "999999999"] }), {
      code: "apps_value_person_unknown",
      message: "Attendees: must be someone in this home."
    });
    await assert.rejects(gate.update(ctx, "meetings", review.id, { about: [acme.id, "999999999"] }), {
      code: "apps_link_value_missing",
      message: "About: that Contacts doesn't exist."
    });
  });

  await context.test("a list holds at most 50", async () => {
    const many = Array.from({ length: 51 }, (_, index) => String(100000 + index));
    await assert.rejects(gate.update(ctx, "meetings", review.id, { about: many }), {
      code: "apps_value_many_too_many",
      message: "About: at most 50."
    });
  });

  await context.test("a record made before the field reads it as empty, and a field without multiple keeps its one value", async () => {
    const before = await read(older.id);
    assert.deepEqual([before.attendees, before.about, before.organiser], [null, null, { id: kim, label: "Kim" }]);
    await assert.rejects(gate.update(ctx, "meetings", older.id, { organiser: [kim, lee] }), { code: "apps_value_person_invalid" });
  });

  await context.test("a filter finds the records whose list holds a value", async () => {
    const table = await tableOf("meetings");
    const where = (formula, values) => {
      const plan = compileWhere(celSchema(table), formula);
      return { plan: planToIds(plan, new Map(table.fields.map((field) => [field.key, field.id]))), variables: { ...celSchema(table), params: "dyn" }, values: { params: values } };
    };
    const titles = async (formula, values) => (await gate.read(ctx, "meetings", { where: where(formula, values) })).records.map((record) => record[table.fields.find((field) => field.key === "title").id]);
    assert.deepEqual(await titles("=params.who in attendees", { who: kim }), ["Review"], "Kim's meetings");
    assert.deepEqual(await titles("=params.contact in about", { contact: acme.id }), ["Review"], "Acme's meetings");
    assert.deepEqual(await titles("=!(params.who in attendees)", { who: kim }), ["Kick-off"], "and the others, an empty list among them");
  });

  await context.test("a contact's related records include the meetings whose list names them", async () => {
    const groups = await gate.related(ctx, "contacts", acme.id);
    assert.deepEqual(groups.map((group) => [group.table.key, group.field.key, group.total]), [["meetings", "about", 1]]);
  });

  await context.test("records can't be grouped by a field holding several, and say why", async () => {
    await assert.rejects(gate.totals(ctx, "meetings", { groupBy: await idOf("meetings", "attendees") }), {
      code: "apps_multiple_group",
      message: "Attendees holds several, so records can't be grouped by it: filter by one of them instead."
    });
  });

  await context.test("formulas see the list of ids, and it shows as the names", async () => {
    const table = await tableOf("meetings");
    const shown = await read(review.id);
    const seen = formulaRecord(table, shown);
    assert.deepEqual([seen.attendees, seen.about], [[kim, lee], [beta.id, acme.id]]);
    const field = (key) => table.fields.find((entry) => entry.key === key);
    assert.deepEqual([showValue(field("attendees"), shown.attendees), showValue(field("about"), shown.about)], ["Kim, Lee", "Beta, Acme"]);
    assert.equal(celSchema(table).attendees, "list<string>");
  });

  await context.test("a sheet writes the names comma-separated, and an import reads them back by name", async () => {
    const table = await tableOf("meetings");
    const shown = await read(review.id);
    const field = (key) => table.fields.find((entry) => entry.key === key);
    assert.deepEqual([toCell(field("attendees"), shown.attendees), toCell(field("about"), shown.about)], ["Kim, Lee", "Beta, Acme"]);
    const row = { [field("title").id]: "Imported", [field("attendees").id]: "Lee, Kim", [field("about").id]: "acme, Beta" };
    assert.deepEqual(await gate.importRecords(ctx, "meetings", [row]), { imported: 1, errors: [] });
    const { records } = await gate.read(ctx, "meetings", { where: { plan: { kind: "compare", op: "=", field: { name: field("title").id }, value: '"Imported"' }, variables: {}, values: {} } });
    const imported = await home.byKeys("meetings", records[0]);
    assert.deepEqual([imported.attendees.map((entry) => entry.label), imported.about.map((entry) => entry.label)], [["Lee", "Kim"], ["Acme", "Beta"]]);
  });

  await context.test("only a person, link, file or image field holds several, and nothing that needs one record goes through it", async () => {
    const refused = async (work) => {
      const { code, message } = await work().catch((error) => error);
      return { code, message };
    };
    assert.deepEqual(
      await refused(() => registry.addField(person, "meetings", { key: "notes", type: "text", multiple: true }, options)),
      { code: "apps_field_multiple_invalid", message: "A text field can't hold several: only person, link, file, and image fields can." },
      "a text field"
    );
    assert.deepEqual(
      await refused(() => registry.addField(person, "meetings", { key: "one", type: "link", target: "contacts", multiple: true, unique: true }, options)),
      { code: "apps_field_multiple_invalid", message: "A link field that holds several can't be unique: a one-to-one link points to one record." },
      "a one-to-one link"
    );
    assert.deepEqual(
      await refused(() => registry.addField(person, "meetings", { key: "about_name", type: "lookup", link: "about", field: "name" }, options)),
      { code: "apps_lookup_invalid", message: 'A lookup follows a link field of meetings ("link") that holds one record, and about holds several.' },
      "a lookup"
    );
    assert.deepEqual(
      await refused(() => registry.addField(person, "contacts", { key: "meetings_count", type: "number", rollup: { from: "meetings", link: "about", measure: "count" } }, options)),
      { code: "apps_rollup_invalid", message: 'A roll-up follows a link field of meetings that holds one record ("link"), and about holds several.' },
      "a roll-up"
    );
    const stored = (await tableOf("meetings")).fields.find((field) => field.key === "attendees");
    assert.deepEqual(stored.options, { multiple: true }, "kept in the field's options, as a browser and a bot read them");
  });
});

test("a phone shows a form's fields holding several as picking several, each a chip", () => {
  assert.deepEqual(phoneView([{ form: "new meetings", fields: ["title", "attendees"], several: ["attendees"] }], null).parts, [
    'form "new meetings", attendees picking several, each a chip'
  ]);
});

test("reading 5 meetings with lists of people and contacts and 300 sends the same statements", async (context) => {
  const { gate, ctx, knex, kim, lee, addLists } = await meetings(context, "apps-multi-link-counts", cleanupStack(context));
  await addLists();
  const contacts = await gate.createMany(ctx, "contacts", Array.from({ length: 20 }, (_, index) => ({ name: `C${index}` })));
  /** `count` more meetings, each with both people and two contacts, a hundred at a time. */
  const made = async (from, count) => {
    for (let start = from; start < from + count; start += 100) {
      const size = Math.min(100, from + count - start);
      const rows = Array.from({ length: size }, (_, index) => ({
        title: `M${start + index}`,
        attendees: [kim, lee],
        about: [contacts[(start + index) % 20].id, contacts[(start + index + 1) % 20].id]
      }));
      await gate.createMany(ctx, "meetings", rows);
    }
  };
  const page = { size: 200 };
  await made(0, 5);
  const few = await queriesDuring(knex, () => gate.read(ctx, "meetings", { page }));
  await made(5, 295);
  const many = await queriesDuring(knex, () => gate.read(ctx, "meetings", { page }));
  const listed = await gate.read(ctx, "meetings", { page });
  assert.equal(listed.records.length, 200, "a full page");
  assert.equal(many, few);
});
