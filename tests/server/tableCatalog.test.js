import assert from "node:assert/strict";
import test from "node:test";
import { CATALOG, catalogMatch, catalogProblems, needsOf } from "../../packages/apps/src/server/tableCatalog.js";

// The shared tables' catalog (D-130) is checked as the server starts: every file here passes, and each kind of broken
// file is named. Names people use find their table, singular or plural.
test("the catalog is sound: twenty-four shared tables, links that resolve, three extensions with their one-to-one links", () => {
  assert.deepEqual(catalogProblems([...CATALOG.values()]), []);
  assert.deepEqual([...CATALOG.keys()].sort(), [
    "address_books", "calendar_events", "calendar_notices", "calendars", "contact_sources", "contacts", "crm_contacts", "deals", "departments",
    "event_attendees", "events", "graphics", "list_items", "organisations", "place_categories", "places",
    "shopping_item_shops", "shopping_items", "shopping_purchases", "shopping_shops", "shopping_units", "shopping_wants", "todo_lists", "todos"
  ]);
  // Shopping's (D-166): a shopping list's things are its items, and "shopping list" names its list, not list_items.
  assert.deepEqual(needsOf(CATALOG.get("shopping_wants")), ["shopping_items"]);
  assert.deepEqual(needsOf(CATALOG.get("shopping_item_shops")), ["shopping_items", "shopping_shops"]);
  assert.equal(catalogMatch("shopping list"), "shopping_wants");
  assert.deepEqual(needsOf(CATALOG.get("todos")), ["todo_lists", "contacts"], "its own parent link aside");
  assert.equal(CATALOG.get("crm_contacts").extends, "contacts");
  // A contact's source (D-249): one each, as a book's entry is a contact of its own.
  assert.equal(CATALOG.get("contact_sources").extends, "contacts");
  assert.deepEqual(CATALOG.get("todo_lists").seed, [{ name: "General" }]);
});

test("each kind of broken catalog file is named, table by table", () => {
  const base = { key: "things", label: "Things", description: "Things.", fields: [{ key: "name", type: "text" }] };
  const problems = (...entries) => catalogProblems(entries);
  assert.deepEqual(problems({ ...base, fields: [{ key: "name", type: "texty" }] }), [
    'Catalog table "things": field "name" has an unknown type "texty".',
    'Catalog table "things": it needs a text or link field.'
  ]);
  assert.deepEqual(problems({ ...base, fields: [...base.fields, { key: "owner", type: "link", target: "nobody" }] }), ['Catalog table "things": field "owner" links to "nobody", which isn\'t in the catalog.']);
  assert.deepEqual(problems(base, { ...base, key: "thing_details", label: "Thing details", extends: "things", fields: [{ key: "thing", type: "link", target: "things" }] }), [
    'Catalog table "thing_details": it extends "things", so it needs a required, one-to-one link field to that catalog table.'
  ]);
  assert.deepEqual(problems(
    { ...base, key: "eggs", label: "Eggs", fields: [{ key: "hen", type: "link", target: "hens" }] },
    { ...base, key: "hens", label: "Hens", fields: [{ key: "egg", type: "link", target: "eggs" }] }
  ), ["Catalog tables need each other in a circle: eggs → hens → eggs."]);
  assert.deepEqual(problems(base, { ...base, key: "items", label: "Items", aliases: ["things"] }), ['Catalog table "items": the name "things" is also "things"\'s.']);
  // A layer table (D-252): a layer there is, keeping fields the table has.
  assert.deepEqual(problems({ ...base, layer: "mail", managed: ["name"] }), ['Catalog table "things": its layer "mail" is none of calendars, contacts.']);
  assert.deepEqual(problems({ ...base, layer: "contacts", managed: ["name", "email"] }), ['Catalog table "things": its layer keeps field "email", which it lacks.']);
  assert.deepEqual(problems({ ...base, managed: ["name"] }), ['Catalog table "things": it names fields a layer keeps, but no layer.']);
  assert.deepEqual(problems({ ...base, seed: [{ colour: "red" }] }), ['Catalog table "things": a seed row names field "colour", which it lacks.']);
  assert.deepEqual(problems({ ...base, fields: [{ key: "name", type: "text" }, { key: "name", type: "text" }] }), ['Catalog table "things": field "name" appears twice.']);
});

test("a name finds its shared table by key, label or alias, singular or plural, and nothing else", () => {
  const cases = {
    contacts: "contacts", Contact: "contacts", customers: "contacts", "Address book": "contacts",
    Tasks: "todos", "to-do list": "todos", "To-dos": "todos", "To-do lists": "todo_lists",
    venue: "places", Companies: "organisations", Organization: "organisations", "event attendee": "event_attendees",
    opportunity: "deals", "place category": "place_categories"
  };
  for (const [name, key] of Object.entries(cases)) assert.equal(catalogMatch(name), key, name);
  for (const name of ["plants", "bills", "", "s"]) assert.equal(catalogMatch(name), null, name);
});
