import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// Removing the field a table is titled by (apps.js removeField, D-35): the title moves to the next live stored text
// field, which links to the table are then labelled by, or to none when the table has no other.

/** The home's table `key` as the registry reads it now. */
const tableNow = async (home, key) => (await home.apps.registry.loadTables(home.options)).find((table) => table.key === key);

test("removing a table's title field titles it by its next text field, which its links then show", async (context) => {
  const home = await appsHome(context, { slug: "apps-title-rm" });
  const { registry, gate, apps } = home.apps;
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = home.ctx(person);
  const people = await registry.createTable(person, { key: "people", fields: [{ key: "name", type: "text" }, { key: "age", type: "number" }, { key: "nickname", type: "text" }] }, home.options);
  await registry.createTable(person, { key: "visits", fields: [{ key: "note", type: "text" }, { key: "who", type: "link", target: "people" }] }, home.options);
  const field = (key) => people.fields.find((entry) => entry.key === key).id;
  assert.equal(people.titleFieldId, field("name"));
  const ann = await gate.create(ctx, "people", { [field("name")]: "Ann Smith", [field("nickname")]: "Annie" });
  const visits = await tableNow(home, "visits");
  const who = visits.fields.find((entry) => entry.key === "who").id;
  const visit = await gate.create(ctx, "visits", { [visits.fields.find((entry) => entry.key === "note").id]: "Tea", [who]: ann.id });

  await apps.removeField(person, field("name"), home.options);
  assert.equal((await tableNow(home, "people")).titleFieldId, field("nickname"));
  assert.deepEqual((await gate.get(ctx, "visits", visit.id))[who], { id: ann.id, label: "Annie", obsolete: false, missing: false });
});

test("removing the only text field of a table leaves it with no title", async (context) => {
  const home = await appsHome(context, { slug: "apps-title-none" });
  const { registry, apps } = home.apps;
  const person = { type: "person", id: home.userId, name: "Pat" };
  const rooms = await registry.createTable(person, { key: "rooms", fields: [{ key: "name", type: "text" }, { key: "beds", type: "number" }] }, home.options);
  await apps.removeField(person, rooms.titleFieldId, home.options);
  assert.equal((await tableNow(home, "rooms")).titleFieldId, null);
});
