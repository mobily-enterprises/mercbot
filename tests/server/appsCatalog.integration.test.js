import assert from "node:assert/strict";
import test from "node:test";
import { isPersonal } from "../../packages/apps/src/shared/tableAccess.js";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { createTableCatalog } from "../../packages/apps/src/server/tableCatalog.js";
import { queriesDuring, statementsDuring } from "../support/queryCount.mjs";

// A home's shared tables from the catalog (D-130), on the test database: each is made once with the tables it needs
// first, seeded only when made, and reused after; a home's own table of the same key keeps everything and gains only
// what it lacks. An extension holds one row at most per record of its base, and never takes a shared table's name.

async function setup(context, slug, parts = {}) {
  const home = await appsHome(context, { slug });
  const { registry, gate } = appsParts(home, parts);
  const person = { type: "person", id: String(home.userId), name: "Tester" };
  const ctx = home.ctx(person, { kind: "data" });
  const keys = async () => (await registry.loadTables(home.options)).filter((table) => !table.obsolete).map((table) => table.key).sort();
  return { home, registry, gate, ctx, person, keys, catalog: createTableCatalog({ registry, gate }) };
}

test("a shared table comes with the tables it needs, each made once, seeded once, and linked as the catalog says", async (context) => {
  const { registry, gate, ctx, keys, catalog, home } = await setup(context, "apps-catalog");
  const first = await catalog.ensureTable(ctx, "todos");
  assert.deepEqual(first.made, ["departments", "todo_lists", "organisations", "contacts", "todos"], "needs first");
  assert.deepEqual(await keys(), ["contacts", "departments", "organisations", "todo_lists", "todos"]);
  const tables = await registry.loadTables(home.options);
  const idOf = (key) => tables.find((table) => table.key === key).id;
  const field = (key) => first.table.fields.find((entry) => entry.key === key);
  assert.equal(field("parent").options.target, first.table.id, "a to-do is part of another to-do");
  assert.equal(field("todo_list").options.target, idOf("todo_lists"));
  assert.equal(field("attachment").type, "file");
  assert.equal(first.table.fields[0].key, "title");
  assert.equal(first.table.titleFieldId, field("title").id);
  const lists = await gate.read(ctx, "todo_lists");
  assert.deepEqual(lists.records.map((record) => record[tables.find((table) => table.key === "todo_lists").fields[0].id]), ["General"], "seeded");

  const again = await catalog.ensureTable(ctx, "todos");
  assert.deepEqual(again.made, []);
  assert.equal(again.table.fields.length, first.table.fields.length);
  assert.equal((await gate.read(ctx, "todo_lists")).total, 1, "seed rows only into a table it made");
  await assert.rejects(catalog.ensureTable(ctx, "plants"), { code: "apps_catalog_table_unknown" });
});

test("a home's own table of a shared table's key is reused: it keeps its fields and gains the ones it lacks", async (context) => {
  const { registry, gate, ctx, person, catalog, home } = await setup(context, "apps-catalog-reuse");
  // As the CRM template made it.
  await registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text", required: true }, { key: "company", type: "text" }, { key: "stage", type: "choice", choices: ["Lead", "Customer", "Lost"] }] }, home.options);
  const ann = await gate.create(ctx, "contacts", { name: "Ann", company: "Acme", stage: "Lead" });
  const { table, made } = await catalog.ensureTable(ctx, "contacts");
  assert.deepEqual(made, ["organisations"]);
  const fieldKeys = table.fields.filter((field) => !field.obsolete).map((field) => field.key);
  assert.deepEqual(fieldKeys, [
    "name", "company", "stage", "first_name", "last_name", "photo", "organisation", "role", "email", "phone", "mobile", "address", "website", "birthday", "tags", "owner", "last_contacted", "notes", "comes_from"
  ], "nothing removed or renamed, the catalog's other fields added after");
  const kept = await gate.get(ctx, "contacts", ann.id);
  assert.equal(kept[table.fields.find((field) => field.key === "company").id], "Acme");
});

test("a home's own table gains the fields it lacks at the same cost for 14 as for 2", async (context) => {
  // The home's own contacts (the name and `kept` of the shared table's fields), completed to the shared table's: its
  // fields are added together, once, however many it lacks (a template's install completes tables so, D-130).
  const cost = async (slug, kept) => {
    const { registry, ctx, person, catalog, home } = await setup(context, slug, { context });
    await catalog.ensureTable(ctx, "organisations");
    const shared = (key) => ({ key, type: "text" });
    await registry.createTable(person, { key: "contacts", fields: [{ key: "name", type: "text", required: true }, ...kept.map(shared)] }, home.options);
    await registry.loadTables(home.options);
    const queries = await queriesDuring(home.knex, () => catalog.ensureTable(ctx, "contacts"));
    const keys = (await registry.loadTables(home.options)).find((table) => table.key === "contacts").fields.map((field) => field.key);
    return { queries, keys: keys.length };
  };
  const all = ["first_name", "last_name", "photo", "role", "email", "phone", "mobile", "address", "website", "birthday", "tags", "owner", "last_contacted", "notes", "comes_from"];
  // Each lacks the organisation link, so both look up the table it points to.
  const two = await cost("apps-catalog-lacks-two", all.filter((key) => key !== "notes"));
  const fourteen = await cost("apps-catalog-lacks-14", ["notes"]);
  assert.deepEqual([two.keys, fourteen.keys], [17, 17], "both completed");
  assert.equal(fourteen.queries, two.queries, `14 fields: ${fourteen.queries} queries; 2 fields: ${two.queries}`);
});

test("a shared table made before gains a choice the catalog added, keeping its own and every record's value", async (context) => {
  const { registry, gate, ctx, person, catalog, home } = await setup(context, "apps-catalog-choices");
  // As a home had it before CalDAV and calendar feeds joined the calendar layer, with a choice of its own.
  await registry.createTable(person, { key: "calendars", fields: [{ key: "name", type: "text", required: true }, { key: "provider", type: "choice", choices: ["This app", "Google", "Outlook", "Paper"] }] }, home.options);
  // Linked calendars, made as the layer, whose alone what links a calendar is (D-252).
  const family = await gate.create({ ...ctx, layer: true }, "calendars", { name: "Family", provider: "Google" });
  const { table } = await catalog.ensureTable(ctx, "calendars");
  const provider = table.fields.find((field) => field.key === "provider");
  assert.deepEqual(provider.options.choices, ["This app", "Google", "Outlook", "Paper", "CalDAV", "Calendar feed"]);
  assert.equal((await gate.get(ctx, "calendars", family.id))[provider.id], "Google");
  const work = await gate.create({ ...ctx, layer: true }, "calendars", { name: "Work", provider: "CalDAV" });
  assert.equal((await gate.get(ctx, "calendars", work.id))[provider.id], "CalDAV");

  // Asked again, nothing changes; a field that isn't a choice takes none.
  await catalog.ensureTable(ctx, "calendars");
  const again = (await registry.loadTables(home.options)).find((entry) => entry.key === "calendars").fields.find((field) => field.key === "provider");
  assert.deepEqual(again.options.choices, ["This app", "Google", "Outlook", "Paper", "CalDAV", "Calendar feed"]);
  const name = table.fields.find((field) => field.key === "name");
  await assert.rejects(registry.addChoices(person, name.id, ["X"], home.options), { code: "apps_field_not_choice" });
  // A tags field with no list of its own takes any tag: given choices, it still does, so no record's tag stops being one.
  const labels = await registry.addField(person, "calendars", { key: "labels", type: "tags" }, home.options);
  await gate.create(ctx, "calendars", { name: "Club", labels: ["swimming"] });
  assert.equal((await registry.addChoices(person, labels.id, ["work"], home.options)).options.choices, undefined);
  const club = await gate.create(ctx, "calendars", { name: "Club 2", labels: ["swimming"] });
  assert.deepEqual((await gate.get(ctx, "calendars", club.id))[labels.id], ["swimming"]);
});

test("an extension holds one row per record of its base, made once, and never takes a shared table's name", async (context) => {
  const { registry, gate, ctx, person, catalog, home } = await setup(context, "apps-catalog-extend");
  const vip = await catalog.ensureExtension(ctx, "contacts", { key: "vip_details", label: "VIP details", fields: [{ key: "tier", type: "choice", choices: ["Gold", "Silver"] }] });
  assert.deepEqual(vip.made, ["organisations", "contacts", "vip_details"]);
  const link = vip.table.fields.find((field) => field.key === "contact");
  assert.deepEqual([link.type, link.options.unique, link.options.required], ["link", true, true]);
  const ann = await gate.create(ctx, "contacts", { name: "Ann" });
  await gate.create(ctx, "vip_details", { contact: ann.id, tier: "Gold" });
  await assert.rejects(gate.create(ctx, "vip_details", { contact: ann.id, tier: "Silver" }), { code: "apps_link_unique_taken" });
  assert.deepEqual((await catalog.ensureExtension(ctx, "contacts", { key: "vip_details", fields: [{ key: "since", type: "date" }] })).made, []);
  assert.ok((await registry.loadTables(home.options)).find((table) => table.key === "vip_details").fields.some((field) => field.key === "since"), "a missing field added");

  await assert.rejects(catalog.ensureExtension(ctx, "contacts", { key: "tasks" }), { code: "apps_table_in_catalog" });
  await registry.createTable(person, { key: "notes_log", fields: [{ key: "text", type: "text" }] }, home.options);
  await assert.rejects(catalog.ensureExtension(ctx, "contacts", { key: "notes_log" }), { code: "apps_extension_key_taken" });
  await assert.rejects(catalog.ensureExtension(ctx, "suppliers", { key: "supplier_terms" }), { code: "apps_extension_base_missing" });
  const crm = await catalog.ensureTable(ctx, "crm_contacts");
  assert.deepEqual(crm.made, ["crm_contacts"], "the catalog's own extension, of the contacts already there");
});

test("a template's own table comes after the shared tables it links to, and a second template's shared table is reused", async (context) => {
  const { ctx, keys, catalog } = await setup(context, "apps-catalog-own");
  const bills = {
    key: "bills",
    label: "Bills",
    fields: [{ key: "title", type: "text", required: true }, { key: "provider", type: "link", target: "organisations" }, { key: "amount", type: "money" }]
  };
  // As the household bills template asks: its shared table, then its own.
  assert.deepEqual((await catalog.ensureTable(ctx, "organisations")).made, ["organisations"]);
  const own = await catalog.ensureOwnTable(ctx, bills);
  assert.deepEqual(own.made, ["bills"]);
  assert.equal(own.table.fields.find((field) => field.key === "provider").type, "link");
  assert.deepEqual((await catalog.ensureOwnTable(ctx, bills)).made, [], "made once");
  // A second template's contacts link to the organisations already there.
  assert.deepEqual((await catalog.ensureTable(ctx, "contacts")).made, ["contacts"]);
  assert.deepEqual(await keys(), ["bills", "contacts", "organisations"]);
  // One its template keeps each person's own (D-145) is made so, with its Whose field.
  const diary = await catalog.ensureOwnTable(ctx, { key: "diary_days", label: "Diary days", personal: true, fields: [{ key: "entry", type: "text" }] });
  assert.equal(isPersonal(diary.table), true, "each person's own");
  await assert.rejects(catalog.ensureOwnTable(ctx, { key: "customers", fields: [{ key: "name", type: "text" }] }), { code: "apps_table_in_catalog" });
  await assert.rejects(catalog.ensureOwnTable(ctx, { key: "my_people", label: "People", fields: [{ key: "name", type: "text" }] }), { code: "apps_table_in_catalog" });
});

test("a record's related records come by table and link, a page of each, in a fixed number of queries", async (context) => {
  // The registry never refreshes its cached tables here (its clock held), so the counts hold only the reads' own
  // queries, however long adding the 37 takes (past TRUST_MS's 5 s on a busy machine, a refresh's two queries came in).
  const { home, gate, ctx, catalog } = await setup(context, "apps-catalog-related", { context });
  await catalog.ensureTable(ctx, "todos");
  await catalog.ensureTable(ctx, "deals");
  await catalog.ensureTable(ctx, "crm_contacts");
  const ann = await gate.create(ctx, "contacts", { name: "Ann" });
  const bob = await gate.create(ctx, "contacts", { name: "Bob" });
  const add = async (count) => {
    for (let index = 0; index < count; index += 1) {
      await gate.create(ctx, "todos", { title: `Call ${index}`, contact: ann.id });
      await gate.create(ctx, "deals", { title: `Deal ${index}`, contact: ann.id });
    }
  };
  await add(3);
  await gate.create(ctx, "crm_contacts", { contact: ann.id, stage: "Lead" });
  await gate.create(ctx, "todos", { title: "Bob's", contact: bob.id });

  const groups = await gate.related(ctx, "contacts", ann.id);
  const summary = groups.map((group) => [group.table.key, group.field.key, group.total, group.extension]).sort();
  assert.deepEqual(summary, [["crm_contacts", "contact", 1, true], ["deals", "contact", 3, false], ["todos", "contact", 3, false]]);
  const todos = groups.find((group) => group.table.key === "todos");
  assert.deepEqual(todos.records.map((record) => record[todos.field.id].id), Array(3).fill(String(ann.id)), "only Ann's");
  assert.deepEqual(await gate.related(ctx, "organisations", "999999"), []);

  const few = await queriesDuring(home.knex, () => gate.related(ctx, "contacts", ann.id));
  await add(37);
  const many = await queriesDuring(home.knex, () => gate.related(ctx, "contacts", ann.id));
  assert.equal(many, few, `40 related records each took ${many} queries, 3 took ${few}`);
  const after = await gate.related(ctx, "contacts", ann.id);
  assert.deepEqual(after.find((group) => group.table.key === "todos").records.length, 10, "the first page");
  assert.equal(after.find((group) => group.table.key === "todos").total, 40);
});

test("making a shared table, or finding it made, costs the same queries in a home of 3 tables or 40", async (context) => {
  const cost = async (slug, own) => {
    // The registry never refreshes its cached tables on its own here (its clock held), so "kept" holds only the
    // ensure's own reads, however long the 40 tables take; `changed` still drops them, as another server's change does.
    const { registry, ctx, person, catalog, home } = await setup(context, slug, { context });
    for (let at = 0; at < own; at += 1) {
      await registry.createTable(person, { key: `own_${at}`, fields: Array.from({ length: 8 }, (_, field) => ({ key: `f${field}`, type: "text" })) }, home.options);
    }
    const made = await queriesDuring(home.knex, () => catalog.ensureTable(ctx, "deals"));
    // Found made, with its tables read afresh (another server's change) and then as this server keeps them.
    await registry.changed(home.options);
    const found = await queriesDuring(home.knex, () => catalog.ensureTable(ctx, "deals"));
    return { made, found, kept: await queriesDuring(home.knex, () => catalog.ensureTable(ctx, "deals")) };
  };
  const few = await cost("apps-catalog-cost-few", 3);
  const many = await cost("apps-catalog-cost-many", 40);
  assert.deepEqual(many, few, `40 tables: ${JSON.stringify(many)}; 3 tables: ${JSON.stringify(few)}`);
  assert.equal(few.kept, 0, "a home's tables as this server keeps them");
});

test("making a table costs the same statements whatever its fields and links, and a shared table's chain reads the home's tables once for each table", async (context) => {
  const { registry, ctx, person, catalog, home } = await setup(context, "apps-catalog-cost-tables", { context });
  // Every statement, the transactions' own and AnyAPI's registration among them, but a server's upkeep (queryCount.mjs).
  const counted = (work) => queriesDuring(home.knex, work);
  await registry.createTable(person, { key: "places_seen", fields: [{ key: "name", type: "text" }] }, home.options);
  const table = (key, texts, links) => ({
    key,
    fields: [
      ...Array.from({ length: texts }, (_, at) => ({ key: `t${at}`, type: "text" })),
      ...Array.from({ length: links }, (_, at) => ({ key: `l${at}`, type: "link", target: "places_seen" }))
    ]
  });
  const few = await counted(() => registry.createTable(person, table("few_fields", 1, 1), home.options));
  const many = await counted(() => registry.createTable(person, table("many_fields", 12, 4), home.options));
  assert.equal(many, few, `a table of 16 fields, 4 of them links, took ${many} statements; one of 2 fields, ${few}`);

  // One shared table, then a chain of five, one of them made already: the home's tables are read once for each table
  // ensured, whatever it makes or completes, never again after each change to see it.
  const homeReads = /^select [\s\S]* from "app_tables" where "app_tables"\."workspace_id" = \$1 order by/u;
  const reads = async (work) => (await statementsDuring(home.knex, work, homeReads)).length;
  const one = await reads(() => catalog.ensureTable(ctx, "departments"));
  const chain = { made: [] };
  const five = await reads(async () => Object.assign(chain, await catalog.ensureTable(ctx, "todos")));
  assert.deepEqual(chain.made, ["todo_lists", "organisations", "contacts", "todos"], "departments was made already");
  assert.equal(five, one * 5, `the chain's 5 tables read the home's tables ${five} times; one table, ${one}`);
});

test("a table asking for more links than a table holds is refused in words, however many name the same table", async (context) => {
  const { registry, person, home } = await setup(context, "apps-catalog-many-links", { context });
  await registry.createTable(person, { key: "places_seen", fields: [{ key: "name", type: "text" }] }, home.options);
  const links = Array.from({ length: 60 }, (_, at) => ({ key: `l${at}`, type: "link", target: "places_seen" }));
  await assert.rejects(registry.createTable(person, { key: "trips", fields: links }, home.options), {
    name: "RegistryError",
    message: 'Table "trips" has no room for another link: a table holds 5 links at most, removed ones included.'
  });
});
