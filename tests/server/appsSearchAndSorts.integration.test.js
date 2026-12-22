import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, holdRegistryClock } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { asOwner } from "../support/templateTests.mjs";

// A records piece's search and sorts (D-334): `searchIn` names the fields of words its search box looks in (without it,
// the title alone, as before), and `sorts` offers people a choice of orders, each `{ label, sort }`, as a sort menu
// above the records. Both run in the list query, in the database.

const FIELDS = [
  { key: "name", type: "text", required: true },
  { key: "email", type: "email" },
  { key: "city", type: "text" },
  { key: "visits", type: "number" },
  { key: "joined", type: "date" }
];
const PEOPLE = [
  { name: "Ana Ruiz", email: "ana@harbour.example.com", city: "Lyon", visits: 4, joined: "2030-01-05" },
  { name: "Ben Okafor", email: "ben@school.example.com", city: "Oslo", visits: 9, joined: "2029-06-30" },
  { name: "Cy Moss", email: "cy@example.com", city: "Harbour Town", visits: 1, joined: "2030-02-11" }
];

/** A home with a people table and an app whose screen `list` holds a list piece with `settings`; the save's errors. */
async function peopleApp(context, slug, settings) {
  const cleanup = cleanupStack(context);
  const home = await appsHome(cleanup, { slug });
  const ctx = await asOwner(home);
  const { registry, gate, apps, runtime } = home.apps;
  await registry.createTable(ctx.actor, { key: "people", fields: FIELDS }, home.options);
  await apps.createApp(ctx.actor, { name: "People" }, home.options);
  const piece = { type: "records", kind: "list", from: "people", name: "person", empty: "No people yet.", ...settings };
  const saved = await apps.saveDraft(ctx.actor, "people", { home: "list", screens: { list: { content: [piece] } } }, "v1", home.options);
  const errors = saved.errors.map((error) => `${error.path}: ${error.message}`);
  if (errors.length) return { errors };
  await apps.publish(ctx.actor, "people", {}, home.options);
  const appId = (await apps.find("people", home.options)).id;
  const ask = (state = {}) => runtime.query(ctx, { slug: appId, version: "live", screen: "list", query: "people_shown", state });
  /** The names of the people shown with the screen's state as `state` says, in the list's order. */
  const shown = async (state) => (await ask(state)).records.map((row) => row.name);
  const seed = () => gate.createMany(ctx, "people", PEOPLE);
  return { errors, home, ctx, gate, ask, shown, seed };
}

const SEARCH_IN = { search: "Find a person", searchIn: ["name", "email", "city"] };
const SORTS = { sort: "name", sorts: [{ label: "Name", sort: "name" }, { label: "Most visits", sort: "-visits" }, { label: "Newest", sort: "-joined" }] };

test("a piece's search looks in each field it names, whatever its case", async (context) => {
  const { errors, seed, shown } = await peopleApp(context, "apps-search-in", SEARCH_IN);
  assert.deepEqual(errors, []);
  await seed();
  await context.test("by a piece of a name", async () => {
    assert.deepEqual(await shown({ people_search: "OKAF" }), ["Ben Okafor"]);
  });
  await context.test("by a piece of an email or a city, in any of them", async () => {
    assert.deepEqual(await shown({ people_search: "harbour" }), ["Ana Ruiz", "Cy Moss"]);
  });
  await context.test("nothing typed shows everyone", async () => {
    assert.deepEqual(await shown({ people_search: "" }), ["Ana Ruiz", "Ben Okafor", "Cy Moss"]);
  });
});

test("a piece saved without searchIn searches its title alone, as before", async (context) => {
  const { errors, seed, shown } = await peopleApp(context, "apps-search-title", { search: "Find a person" });
  assert.deepEqual(errors, []);
  await seed();
  assert.deepEqual(await shown({ people_search: "harbour" }), []);
  assert.deepEqual(await shown({ people_search: "moss" }), ["Cy Moss"]);
});

test("a piece's sort menu orders the records by the sort picked, starting at the piece's own", async (context) => {
  const { errors, seed, shown } = await peopleApp(context, "apps-sorts", SORTS);
  assert.deepEqual(errors, []);
  await seed();
  await context.test("the piece's own sort at first", async () => {
    assert.deepEqual(await shown({}), ["Ana Ruiz", "Ben Okafor", "Cy Moss"]);
  });
  await context.test("Most visits first", async () => {
    assert.deepEqual(await shown({ people_sort: "-visits" }), ["Ben Okafor", "Ana Ruiz", "Cy Moss"]);
  });
  await context.test("Newest first", async () => {
    assert.deepEqual(await shown({ people_sort: "-joined" }), ["Cy Moss", "Ana Ruiz", "Ben Okafor"]);
  });
});

test("a piece's searchIn is refused without a search box, or naming a field that isn't words", async (context) => {
  const at = "screens.list.content[0]";
  assert.deepEqual((await peopleApp(context, "apps-search-in-alone", { searchIn: ["name"] })).errors, [`${at}.searchIn: is the fields its search box looks in, so it needs the box: give the piece its "search" label.`]);
  assert.deepEqual((await peopleApp(context, "apps-search-in-number", { search: "Find", searchIn: ["name", "visits"] })).errors, [
    `${at}.searchIn: is the fields of words its search box looks in, 1 to 6 of name, email, city: "visits" isn't one.`
  ]);
});

test("a piece's sorts are refused unless they're 2 to 6 sorts, each a field of its table once", async (context) => {
  const at = "screens.list.content[0]";
  const words = `${at}.sorts: is 2 to 6 orders people choose between, each { "label": "Newest", "sort": "-joined" }: a field of the table, "-" before it for the largest or latest first.`;
  assert.deepEqual((await peopleApp(context, "apps-sorts-one", { sorts: [{ label: "Name", sort: "name" }] })).errors, [words]);
  assert.deepEqual((await peopleApp(context, "apps-sorts-twice", { sorts: [{ label: "Name", sort: "name" }, { label: "Again", sort: "name" }] })).errors, [
    `${at}.sorts[1].sort: "name" is already another sort's: each sort once.`
  ]);
});

test("a search over several fields and a picked sort cost the same statements at a few records as at hundreds", async (context) => {
  holdRegistryClock(context);
  const { home, ctx, gate, ask } = await peopleApp(context, "apps-search-sorts-cost", { ...SEARCH_IN, ...SORTS });
  const person = (index) => ({ name: `Person ${String(index).padStart(3, "0")}`, email: `p${index}@example.com`, city: index % 3 ? "Lyon" : "Harbour Town", visits: index });
  const seed = async (from, count) => {
    for (let start = from; start < from + count; start += 100) {
      await gate.createMany(ctx, "people", Array.from({ length: Math.min(100, from + count - start) }, (_, offset) => person(start + offset)));
    }
  };
  const state = { people_search: "harbour", people_sort: "-visits" };
  const read = async () => {
    let answer = null;
    const queries = await queriesDuring(home.knex, async () => (answer = await ask(state)));
    return { queries, total: answer.total, first: answer.records[0]?.name };
  };
  await seed(0, 6);
  await ask(state); // the app and its tables, read once
  const few = await read();
  await seed(6, 294);
  const many = await read();
  assert.deepEqual([few.total, few.first, many.total, many.first], [2, "Person 003", 100, "Person 297"]);
  assert.equal(many.queries, few.queries);
});
