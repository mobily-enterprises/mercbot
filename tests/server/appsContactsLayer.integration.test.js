import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { queriesDuring } from "../support/queryCount.mjs";
import { earlierTransactionsEnded } from "../support/testDatabase.mjs";
import { testServerEnv } from "../support/testEnv.mjs";
import { createHomeZone } from "../../packages/apps/src/server/homeZone.js";
import { createScripts } from "../../packages/apps/src/server/scripts.js";
import { createLayerParts } from "../../packages/apps/src/server/layerParts.js";
import { withLayerWrites } from "../../packages/apps/src/server/layerWrites.js";

// The contacts layer (D-249) on the test database, as a screen's Address books part asks it: the home's Google and
// Outlook address books listed, one linked and read into the home's shared contacts a page at a time (more than a run's
// own record calls allow, as a book holds thousands), each entry a contact of its own with its source, never merged
// with one the home added, and a job keeping the linked books current. A stand-in for Google and Outlook answers as
// appConnected.js's `run` does.

const catalog = (key) => JSON.parse(readFileSync(new URL(`../../packages/apps/catalog/${key}.json`, import.meta.url), "utf8"));
const CONTACT_FIELDS = ["name", "first_name", "last_name", "email", "phone", "organisation", "role", "address", "birthday", "notes", "comes_from"];
const BOOK_SIZE = 200;
const person = (index) => ({
  id: `people/c${index}`,
  etag: "1",
  removed: false,
  name: `Person ${index}`,
  firstName: "Person",
  lastName: String(index),
  emails: [`p${index}@example.com`],
  phones: [],
  organisation: `Org ${index % 4}`,
  role: "",
  address: "",
  birthday: null
});

/** Google and Outlook as apps' scripts reach them, each request kept: a book of BOOK_SIZE contacts, pages of its size. */
function providers() {
  const asked = [];
  const writes = [];
  const contacts = Array.from({ length: BOOK_SIZE }, (_, index) => person(index));
  return {
    asked,
    usable: () => true,
    // Every account here is one anyone may change: none is kept by its connector (appConnected.js mayChange).
    mayChange: async () => {},
    choices: async () => [],
    actions: async () => [],
    writes,
    // How Google answers a contact's change: done, or a refusal (D-253).
    writeAnswer: null,
    async run(_call, request) {
      asked.push(request);
      const { app, action, input } = request;
      if (action.startsWith("contact_change.")) {
        writes.push([action, input.contactId, input.changes ?? null]);
        return this.writeAnswer || { status: "done", result: { id: input.contactId, etag: "2" } };
      }
      if (!action.startsWith("contacts_info.")) throw new Error(`unexpected ${action}`);
      if (action === "contacts_info.books") {
        return app === "outlook"
          ? { error: "There's no connected contacts account." }
          : { accounts: [{ account: "Google Contacts: pat@example.com", books: [{ id: "contactGroups/myContacts", name: "My Contacts", count: BOOK_SIZE, primary: true }] }] };
      }
      const from = Number(input.pageToken || 0);
      const next = from + input.pageSize < BOOK_SIZE ? String(from + input.pageSize) : "";
      return { expired: false, contacts: input.syncToken ? [] : contacts.slice(from, from + input.pageSize), nextPageToken: next, syncToken: next ? "" : "s1" };
    }
  };
}

const KEEP_UP = {
  key: "keep_up",
  kind: "job",
  summary: "Keeps the linked address books current.",
  settings: { every: "15min" },
  code: "async function main() { return addressBooks.catchUp(); }",
  tests: [{ name: "catches up", input: {}, addressBooks: { catchUp: { synced: [] } }, expect: { synced: [] } }]
};

const NEW_CONTACTS = {
  key: "new_contacts",
  kind: "action",
  summary: "Chooses the address book new contacts go to.",
  code: "async function main(input) { return addressBooks.newContacts(input.id); }",
  tests: [{ name: "chooses it", input: { id: "1" }, addressBooks: { newContacts: { newContacts: "1" } }, expect: { newContacts: "1" } }]
};

test("the Address books part reads a whole address book into the home's contacts, and the contacts layer keeps them", async (context) => {
  const cleanup = cleanupStack(context);
  const google = providers();
  const home = await appsHome(cleanup, { slug: "apps-contacts-layer", extras: { inputs: { "mercbot.app-connected": google } } });
  const { knex, userId, options } = home;
  let scripts = null;
  const { resources, repository, registry, gate, apps, systemContext, roleOf } = appsParts(home, {
    context,
    // The apps' rules on saving, wired as the apps runtime wires them (appsRuntime.js): read once for a call's many saves.
    rules: () => scripts
  });
  const env = testServerEnv({ APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test", AUTH_LOCAL_SESSION_SECRET: "contacts layer test secret" });
  scripts = createScripts({ roleOf, resources, repository, systemContext, registry, gate, apps, env, connected: () => google });
  cleanup.after(() => scripts.close());
  const owner = { type: "person", id: String(userId), name: "Pat" };
  await registry.createTable(owner, { key: "organisations", fields: catalog("organisations").fields.filter((field) => ["name"].includes(field.key)) }, options);
  await registry.createTable(owner, { key: "contacts", fields: catalog("contacts").fields.filter((field) => CONTACT_FIELDS.includes(field.key)) }, options);
  for (const key of ["address_books", "contact_sources"]) await registry.createTable(owner, { key, fields: catalog(key).fields }, options);
  await apps.createApp(owner, { name: "Contacts" }, options);
  for (const script of [KEEP_UP, NEW_CONTACTS]) assert.deepEqual((await scripts.save(owner, "contacts", script, options)).errors, [], script.key);
  const screen = "people";
  const definition = { home: screen, screens: { [screen]: { title: "People", content: [{ type: "address_books", title: "Your address books" }] } } };
  assert.deepEqual((await apps.saveDraft(owner, "contacts", definition, "The address books part", options)).errors, []);
  await earlierTransactionsEnded(knex);
  await apps.publish(owner, "contacts", {}, options);
  const app = await apps.find("contacts", options);
  await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-contacts", "outlook"]) });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx(owner);
  const tables = await registry.loadTables(options);
  const byKey = (table, record) => {
    const fields = tables.find((entry) => entry.key === table).fields;
    return Object.fromEntries(fields.map((field) => [field.key, record.values?.[field.id] ?? record[field.id] ?? null]));
  };
  const all = async (table) => {
    const found = [];
    for (let page = 1; ; page += 1) {
      const { records } = await gate.read(ctx, table, { page: { size: 100, number: page } });
      found.push(...records.map((record) => ({ id: String(record.id), ...byKey(table, record) })));
      if (records.length < 100) return found;
    }
  };
  // Someone the home already has, by the email Google has for them too.
  await gate.create(ctx, "contacts", { name: "Person Seven (from the fair)", email: "p7@example.com" });

  const part = createLayerParts({ apps, scripts });
  const ask = (op, input = {}) => part.ask(options, "address_books", { slug: "contacts", screen, path: "content/0", op, input });
  const field = (key) => tables.find((table) => table.key === "contacts").fields.find((entry) => entry.key === key);
  const locked = { statusCode: 409, code: "apps_layer_locked", message: "This contact comes from Google Contacts: change it there, and it changes here." };
  // The layers' schedule standing in for write-through: each lease given, but for the books another sync holds (`held`).
  const held = new Set();
  const schedule = { forHome: () => ({ note: async () => {}, forget: async () => {}, lease: async (id) => (held.has(String(id)) ? null : async () => {}) }) };
  const through = withLayerWrites(gate, { registry, connected: () => google, systemContext, schedule: () => schedule, homeZone: createHomeZone({ resources }) });
  let contacts = [];
  let book = null;
  let synced = null;
  let ours = null;

  await context.test("the part lists the address books of the home's Google account, names Outlook, which has none, and CardDAV, not allowed yet", async () => {
    assert.deepEqual(await ask("available"), {
      books: [{ provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: BOOK_SIZE, primary: true, linked: null, status: null }],
      problems: [
        { provider: "Outlook", problem: "There's no connected contacts account", notAllowed: false },
        { provider: "CardDAV", problem: "this app may not use carddav: the home's owners and admins allow connected accounts in the app's Logic tab", notAllowed: true }
      ]
    });
  });

  await context.test("a script choosing an address book that isn't linked for new contacts hears why in the layer's words", async () => {
    await assert.rejects(scripts.runNamed("action", app.id, "new_contacts", { id: "999999999" }, { kind: "button" }, null, options, { confirms: [] }), {
      statusCode: 422,
      code: "apps_script_failed",
      message: "Something went wrong in “Chooses the address book new contacts go to.”: That address book isn't linked any more, so new contacts can't go to it."
    });
  });

  await context.test("the part asks only what it makes, and only where its screen has it", async () => {
    await assert.rejects(ask("delete"), { statusCode: 400, code: "apps_address_books_ask", message: "An address books part lists, links, unlinks or syncs address books." });
    await assert.rejects(part.ask(options, "address_books", { slug: "contacts", screen, path: "content/1", op: "available" }), {
      statusCode: 404, code: "apps_address_books_not_found", message: "This screen no longer has these address books: open the app again to see it as it is now."
    });
  });

  await context.test("a linked book comes in whole, a page at a time: a contact and a source each, never merged with the home's own", async () => {
    // Linked, the first pages come in at once, more than a run's own fifty record calls; the part reads on to the end.
    const linked = await ask("link", { provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts" });
    assert.deepEqual([linked.done, linked.total], [false, 150]);
    assert.deepEqual(await ask("sync", { id: linked.id }), { changed: 50, done: true, total: BOOK_SIZE });
    contacts = await all("contacts");
    assert.equal(contacts.length, BOOK_SIZE + 1, "one contact each, and the home's own beside them, never merged");
    assert.deepEqual(contacts.filter((contact) => contact.email === "p7@example.com").map((contact) => [contact.name, contact.comes_from ?? ""]).sort(), [
      ["Person 7", "Google Contacts: pat@example.com · My Contacts"],
      ["Person Seven (from the fair)", ""]
    ], "each says where it comes from; the home's own, nowhere");
    assert.deepEqual((await all("organisations")).map((organisation) => organisation.name).sort(), ["Org 0", "Org 1", "Org 2", "Org 3"]);
    const sources = await all("contact_sources");
    assert.equal(sources.length, BOOK_SIZE);
    assert.deepEqual([...new Set(sources.map((source) => String(source.address_book?.id ?? source.address_book)))], [String(linked.id)], "every source of the one book");
    assert.equal(new Set(sources.map((source) => String(source.contact?.id ?? source.contact))).size, BOOK_SIZE, "one source a contact");
    [book] = await all("address_books");
    assert.deepEqual([book.cursor, book.contacts_in, String(book.linked_by?.id ?? book.linked_by)], ["s1", BOOK_SIZE, String(userId)]);
    assert.equal((await ask("available")).books[0].status.contactsIn, BOOK_SIZE, "the picker shows it read");
    synced = contacts.find((contact) => contact.name === "Person 3");
    ours = contacts.find((contact) => contact.name === "Person Seven (from the fair)");
  });

  await context.test("the app's job keeps a linked book current, asking Google from its cursor", async () => {
    await scripts.setEnabled(owner, "contacts", "keep_up", true, options);
    await knex("app_scripts").where({ app_id: app.id, key: "keep_up", draft: false }).update({ next_run_at: knex.raw("now() - interval '1 minute'") });
    await scripts.runDue({ matchChanges: async () => ({ matches: [], count: 0 }), max: 1 });
    const runs = await knex("app_script_runs").whereIn("script_id", knex("app_scripts").select("id").where({ app_id: app.id, key: "keep_up" })).select("ok", "error");
    assert.deepEqual(runs.map((run) => [run.ok, run.error ?? null]), [[true, null]]);
    assert.equal(google.asked.at(-1).input.syncToken, "s1");
    assert.equal((await all("address_books"))[0].problem, null, "read with nothing new");
  });

  // The layer's locks (D-252): the fields it keeps are never removed or renamed, and on a contact of a linked book they
  // change only through the layer, whoever writes; its other fields, and the home's own contacts, change freely.
  await context.test("a field the contacts layer keeps is never removed or renamed, and its words may change", async () => {
    await assert.rejects(apps.removeField(owner, field("email").id, options), {
      statusCode: 409, code: "apps_field_layer_kept", message: "Email is kept by the contacts layer, so it can't be removed or renamed."
    });
    await assert.rejects(registry.renameField(owner, field("name").id, { key: "full_name" }, options), {
      statusCode: 409, code: "apps_field_layer_kept", message: "Name is kept by the contacts layer, so it can't be removed or renamed."
    });
    assert.equal((await registry.renameField(owner, field("name").id, { label: "Full name" }, options)).label, "Full name");
  });

  await context.test("a linked contact's kept fields change only through the layer, whoever writes; its notes and the home's own contacts freely", async () => {
    await assert.rejects(gate.update(ctx, "contacts", synced.id, { phone: "+34 600" }), locked);
    await assert.rejects(gate.updateMany(ctx, "contacts", [{ id: ours.id, values: { name: "Seven" } }, { id: synced.id, values: { name: "Three" } }]), locked);
    await assert.rejects(gate.markObsolete(ctx, "contacts", synced.id), locked);
    await assert.rejects(gate.markObsoleteMany(ctx, "contacts", [synced.id]), locked);
    // A bot's bulk change (a sheet of changes) is held to the same lock, a put-away row too.
    await assert.rejects(gate.changeRecords(ctx, "contacts", [{ id: synced.id, values: { [field("phone").id]: "+34 600" } }]), locked);
    await assert.rejects(gate.changeRecords(ctx, "contacts", [{ id: synced.id, obsolete: true }]), locked);
    await gate.update(ctx, "contacts", synced.id, { notes: "Met at the fair" });
    await gate.update(ctx, "contacts", ours.id, { name: "Seven" });
    assert.deepEqual((await all("contacts")).filter((contact) => [synced.id, ours.id].includes(contact.id)).map((contact) => [contact.name, contact.phone ?? "", contact.notes]).sort(),
      [["Person 3", "", "Met at the fair"], ["Seven", "", null]]);
  });

  // The lock reads a call's sources and their books a hundred at a time, never one a contact.
  await context.test("the lock refuses a change of 50 linked contacts in the statements it takes for 5, one at a time or a sheet of them", async () => {
    const ids = contacts.filter((contact) => contact.comes_from && contact.id !== synced.id).map((contact) => contact.id);
    const refused = (count, change) => queriesDuring(knex, () => assert.rejects(change(ids.slice(0, count)), locked));
    const many = (some) => gate.updateMany(ctx, "contacts", some.map((id) => ({ id, values: { phone: "+34 601" } })));
    const sheet = (some) => gate.changeRecords(ctx, "contacts", some.map((id) => ({ id, values: { [field("phone").id]: "+34 601" } })));
    const away = (some) => gate.markObsoleteMany(ctx, "contacts", some);
    const counts = async (count) => [await refused(count, many), await refused(count, sheet), await refused(count, away)];
    assert.deepEqual(await counts(50), await counts(5));
  });

  // Write-through (D-253): through the gate as apps' callers have it, a linked contact's change goes to Google first,
  // as the person who linked the book, then here; refused, nothing changes here; removed, it's deleted there first.
  await context.test("a linked contact's change goes to Google first, then here", async () => {
    await through.update(ctx, "contacts", synced.id, { phone: "+34 600", notes: "Met at the fair, twice" });
    assert.deepEqual(google.writes, [["contact_change.change", "people/c3", { phone: "+34 600" }]]);
    const now = (await all("contacts")).find((contact) => contact.id === synced.id);
    assert.deepEqual([now.phone, now.notes], ["+34 600", "Met at the fair, twice"]);
    assert.equal((await all("contact_sources")).find((source) => String(source.contact?.id) === synced.id).version, "2");
  });

  // What write-through adds to a change of many linked contacts' own fields: a read of their sources, one of their books,
  // a hundred at a time, never one a contact; the statements it sends beyond the gate's own for the same change.
  await context.test("what write-through adds to a change of 50 linked contacts is the statements it adds for 5", async () => {
    const linkedIds = (await all("contact_sources")).map((source) => String(source.contact?.id ?? source.contact)).filter((id) => id !== synced.id);
    const notesFor = (count, note) => linkedIds.slice(0, count).map((id) => ({ id, values: { notes: `${note} ${count}` } }));
    const added = async (count) => {
      const wrapped = await queriesDuring(knex, () => through.updateMany(ctx, "contacts", notesFor(count, "through")));
      const plain = await queriesDuring(knex, () => gate.updateMany(ctx, "contacts", notesFor(count, "plain")));
      return wrapped - plain;
    };
    const [few, many] = [await added(5), await added(50)];
    assert.equal(many, few, `write-through added ${few} statements to 5 contacts' change, ${many} to 50's`);
  });

  await context.test("a whole contact saved (the Data tab sends every field) sends Google only what changed: here, nothing it keeps", async () => {
    const whole = (await all("contacts")).find((contact) => contact.id === synced.id);
    const sent = google.writes.length;
    const asSaved = Object.fromEntries(CONTACT_FIELDS.filter((key) => key !== "organisation").map((key) => [key, whole[key]]));
    await through.update(ctx, "contacts", synced.id, { ...asSaved, notes: "Met at the fair, thrice" });
    assert.equal(google.writes.length, sent, "nothing Google keeps changed, so nothing is asked of it");
    assert.equal((await all("contacts")).find((contact) => contact.id === synced.id).notes, "Met at the fair, thrice");
  });

  await context.test("when Google refuses a linked contact's change, nothing changes here and the person reads why", async () => {
    google.writeAnswer = { error: "Request had insufficient authentication scopes." };
    try {
      await assert.rejects(through.update(ctx, "contacts", synced.id, { phone: "+34 700" }), {
        statusCode: 422, code: "apps_layer_refused", message: "Google Contacts didn't take the change, so nothing changed: Request had insufficient authentication scopes."
      });
    } finally {
      google.writeAnswer = null;
    }
    assert.equal((await all("contacts")).find((contact) => contact.id === synced.id).phone, "+34 600");
  });

  // The gate's checks of the values come first, as a new contact's do: only what it accepts goes to Google.
  await context.test("a linked contact's change with a value the gate refuses is its 400, and nothing goes to Google", async () => {
    const sent = google.writes.length;
    await assert.rejects(through.update(ctx, "contacts", synced.id, { email: "pat at work" }), { statusCode: 400, code: "apps_value_email_invalid" });
    await assert.rejects(through.updateMany(ctx, "contacts", [{ id: synced.id, values: { email: "pat at work" } }]), {
      statusCode: 400, code: "apps_value_email_invalid"
    });
    assert.equal(google.writes.length, sent, "nothing was sent to Google");
  });

  await context.test("a linked contact put away is deleted in Google first, then put away here", async () => {
    await through.markObsolete(ctx, "contacts", synced.id);
    assert.deepEqual(google.writes.at(-1), ["contact_change.remove", "people/c3", null]);
    assert.equal((await all("contacts")).some((contact) => contact.id === synced.id), false, "put away here once deleted there");
  });

  await context.test("a new contact is refused in words while another sync reads the chosen book, or when Google refuses it, and nothing is added", async () => {
    assert.deepEqual(await ask("newContacts", { id: book.id }), { newContacts: book.id });
    const before = { writes: google.writes.length, contacts: (await all("contacts")).length };
    held.add(String(book.id));
    try {
      await assert.rejects(through.create(ctx, "contacts", { name: "Bo", email: "bo@example.com" }), {
        statusCode: 409, code: "apps_layer_busy", message: "Google Contacts is being brought up to date: try again in a moment."
      });
    } finally {
      held.delete(String(book.id));
    }
    assert.equal(google.writes.length, before.writes, "nothing asked of Google while another sync reads the book");
    google.writeAnswer = { error: "Request had insufficient authentication scopes." };
    try {
      await assert.rejects(through.create(ctx, "contacts", { name: "Bo", email: "bo@example.com" }), {
        statusCode: 422, code: "apps_layer_refused", message: "Google Contacts didn't take the new contact, so nothing was added: Request had insufficient authentication scopes."
      });
    } finally {
      google.writeAnswer = null;
    }
    assert.equal((await all("contacts")).length, before.contacts, "refused or busy, nothing added here");
  });

  await context.test("a new contact goes to the book chosen for new contacts, there first, its source kept; with none chosen, the home's own", async () => {
    assert.deepEqual(await ask("newContacts", { id: book.id }), { newContacts: book.id });
    const bo = await through.create(ctx, "contacts", { name: "Bo", email: "bo@example.com" });
    assert.deepEqual(google.writes.at(-1), ["contact_change.add", undefined, { name: "Bo", email: "bo@example.com" }]);
    assert.equal((await all("contact_sources")).filter((source) => String(source.contact?.id) === String(bo.id)).length, 1);
    assert.equal((await all("contacts")).find((contact) => contact.id === String(bo.id)).comes_from, "Google Contacts: pat@example.com · My Contacts");
    assert.deepEqual(await ask("newContacts", { id: "" }), { newContacts: null });
    const writes = google.writes.length;
    const cy = await through.create(ctx, "contacts", { name: "Cy" });
    assert.equal((await all("contact_sources")).some((source) => String(source.contact?.id) === String(cy.id)), false);
    assert.equal(google.writes.length, writes, "nothing asked of Google");
  });

  await context.test("an app its owners haven't let use Outlook hears so, as not allowed", async () => {
    await knex("apps").where({ id: app.id }).update({ connected_access: JSON.stringify(["google-contacts"]) });
    assert.deepEqual((await ask("available")).problems.map((problem) => [problem.provider, problem.notAllowed]), [["Outlook", true], ["CardDAV", true]]);
  });

  // What links a book is the layer's (the review, 5 Dec 2026): by hand, refused; as the layer, as a CardDAV book.
  await context.test("a linked book's provider and linker change only through the layer", async () => {
    const words = "This address book is linked to Google Contacts: it's linked, unlinked and kept by the contacts layer (an Address books part), " +
      "so its account, its id there, who linked it and its contacts' links aren't changed by hand.";
    await assert.rejects(gate.update(ctx, "address_books", book.id, { provider: "CardDAV" }), { statusCode: 409, code: "apps_layer_locked", message: words });
    await assert.rejects(gate.update(ctx, "address_books", book.id, { linked_by: null }), { statusCode: 409, code: "apps_layer_locked", message: words });
    await gate.update({ ...ctx, layer: true }, "address_books", book.id, { provider: "CardDAV" });
    assert.equal((await all("address_books"))[0].provider, "CardDAV");
  });

  // A CardDAV book's contacts are held to the same lock, and named as what they are (D-259), never as Google's.
  await context.test("a CardDAV book's contacts are held to the same lock, and named as what they are", async () => {
    const four = contacts.find((contact) => contact.name === "Person 4");
    await assert.rejects(gate.update(ctx, "contacts", four.id, { phone: "+34 800" }), {
      statusCode: 409, code: "apps_layer_locked", message: "This contact comes from a CardDAV address book: change it there, and it changes here."
    });
    google.writeAnswer = { error: "Forbidden." };
    try {
      await assert.rejects(through.update(ctx, "contacts", four.id, { phone: "+34 800" }), {
        statusCode: 422, code: "apps_layer_refused", message: "The CardDAV address book didn't take the change, so nothing changed: Forbidden."
      });
    } finally {
      google.writeAnswer = null;
    }
  });
});
