import assert from "node:assert/strict";
import test from "node:test";
import { createContactsSync } from "../../packages/apps/src/server/contactsSync.js";

// The contacts layer's sync (D-249) on an in-memory home (the shared address_books, contact_sources, contacts and
// organisations tables, read and written as a script's records are) and a stand-in provider answering contacts_info as
// Google and Outlook do.

/** A home's records: get, list (by the few filters the layer asks), the single and many writes, every call counted. */
function home() {
  const tables = { address_books: new Map(), contact_sources: new Map(), contacts: new Map(), organisations: new Map() };
  let next = 1;
  const calls = [];
  const make = (table, values) => {
    const row = { id: String(next++), ...values };
    tables[table].set(row.id, row);
    return { ...row };
  };
  const change = (table, id, values) => Object.assign(tables[table].get(String(id)), values);
  const rec = async (operation, table, ...args) => {
    calls.push([operation, table]);
    const rows = tables[table];
    if (operation === "get") return rows.get(String(args[0])) ? { ...rows.get(String(args[0])) } : null;
    if (operation === "create") return make(table, args[0]);
    if (operation === "createMany") return args[0].map((values) => make(table, values));
    if (operation === "update") return { ...change(table, args[0], args[1]) };
    if (operation === "updateMany") return args[0].map(({ id, values }) => ({ ...change(table, id, values) }));
    if (operation === "markObsoleteMany") return args[0].forEach((id) => change(table, id, { obsolete: true }));
    // The where formulas the layer asks: "field == params.x" or "field in params.x", joined by && and ||.
    const { where, params, limit, sort } = args[0];
    const holds = (row, condition) => {
      const [, field, operator, name] = /(\w+) (==|in) params\.(\w+)/u.exec(condition);
      return operator === "in" ? params[name].includes(row[field]) : String(row[field]) === String(params[name]);
    };
    const matches = (row) => !row.obsolete && where.slice(1).split("||").some((either) => either.split("&&").every((condition) => holds(row, condition)));
    const found = [...rows.values()].filter(matches);
    if (sort) found.sort((x, y) => String(x[sort] ?? "").localeCompare(String(y[sort] ?? "")));
    return found.slice(0, limit).map((row) => ({ ...row }));
  };
  const live = (table) => [...tables[table].values()].filter((row) => !row.obsolete);
  return { tables, rec, calls, live };
}

/** A provider answering each contacts_info action from `answers` (a function per action), every request kept. */
function provider(answers) {
  const asked = [];
  const ask = async (book, action, input) => {
    asked.push({ provider: book.provider, account: book.account, via: action, ...input });
    const answer = answers[input.action];
    return typeof answer === "function" ? answer(input) : answer;
  };
  return { asked, ask };
}

const NOW = () => new Date("2030-03-01T09:00:00Z");
const person = (id, etag, extra = {}) => ({
  id, etag, removed: false, name: `Person ${id}`, firstName: "", lastName: "", emails: [`${id}@example.com`], phones: [], organisation: "", role: "", address: "", birthday: null, ...extra
});
const gone = (id) => ({ id, etag: "", removed: true, name: "", firstName: "", lastName: "", emails: [], phones: [], organisation: "", role: "", address: "", birthday: null });
const GOOGLE = { provider: "Google", account: "Google Contacts: pat@example.com", externalId: "contactGroups/myContacts", name: "My Contacts" };
const OUTLOOK = { provider: "Outlook", account: "Outlook: pat@work.example", externalId: "contacts", name: "Contacts" };

test("a linked book comes in whole: each contact with its source, an organisation made once, the cursor kept", async () => {
  const { rec, live } = home();
  const { ask, asked } = provider({
    changes: { contacts: [person("a", "1", { organisation: "Acme", role: "Buyer" }), person("b", "1", { organisation: "Acme" })], nextPageToken: "", syncToken: "s1" }
  });
  const { book, read } = await createContactsSync({ rec, ask, now: NOW }).link(GOOGLE);
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  assert.deepEqual(asked.map((entry) => [entry.account, entry.bookId, entry.syncToken]), [[GOOGLE.account, "contactGroups/myContacts", ""]]);
  const [acme] = live("organisations");
  assert.deepEqual(live("organisations").map((organisation) => organisation.name), ["Acme"]);
  assert.deepEqual(live("contacts").map((contact) => [contact.name, contact.email, contact.organisation, contact.role]), [
    ["Person a", "a@example.com", acme.id, "Buyer"],
    ["Person b", "b@example.com", acme.id, ""]
  ]);
  assert.deepEqual(live("contact_sources").map((source) => [source.external_id, source.address_book, source.made]), [["a", book.id, true], ["b", book.id, true]]);
  assert.deepEqual([live("address_books")[0].cursor, live("address_books")[0].contacts_in, live("address_books")[0].synced], ["s1", 2, "2030-03-01T09:00:00.000Z"]);
});

test("someone already here by email is the same person: one more source, and only what they lack filled", async () => {
  const { rec, live } = home();
  await rec("create", "contacts", { name: "Ana (from the shop)", email: "Ana@Example.com", phone: "", role: "Owner" });
  const { ask } = provider({ changes: { contacts: [person("ana", "1", { name: "Ana Ruiz", emails: ["Ana@Example.com"], phones: ["+34 600"], role: "CEO" })], nextPageToken: "", syncToken: "s1" } });
  await createContactsSync({ rec, ask, now: NOW }).link(GOOGLE);
  assert.deepEqual(live("contacts").map((contact) => [contact.name, contact.phone, contact.role]), [["Ana (from the shop)", "+34 600", "Owner"]]);
  assert.deepEqual(live("contact_sources").map((source) => [source.contact, source.made]), [[live("contacts")[0].id, false]]);
});

test("the same person in Google and in Outlook is one contact with two sources", async () => {
  const { rec, live } = home();
  const both = { contacts: [person("x", "1", { emails: ["sam@example.com"] })], nextPageToken: "", syncToken: "s1" };
  const sync = createContactsSync({ rec, ask: provider({ changes: both }).ask, now: NOW });
  await sync.link(GOOGLE);
  await sync.link(OUTLOOK);
  assert.equal(live("contacts").length, 1);
  assert.deepEqual(live("contact_sources").map((source) => [source.contact, source.made]), [[live("contacts")[0].id, true], [live("contacts")[0].id, false]]);
});

test("a change comes in to a contact its link made; the home's own is left as the home changed it", async () => {
  const { rec, live } = home();
  await rec("create", "contacts", { name: "Home's Ana", email: "ana@example.com" });
  let contacts = [person("ana", "1"), person("bo", "1")];
  const sync = createContactsSync({ rec, ask: provider({ changes: () => ({ contacts, nextPageToken: "", syncToken: "s" }) }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  contacts = [person("ana", "2", { name: "Ana Changed" }), person("bo", "2", { name: "Bo Changed" })];
  assert.equal((await sync.sync(book.id)).changed, 2);
  assert.deepEqual(live("contacts").map((contact) => contact.name), ["Home's Ana", "Bo Changed"]);
  assert.deepEqual(live("contact_sources").map((source) => source.version), ["2", "2"]);
  assert.equal((await sync.sync(book.id)).changed, 0, "a version already kept changes nothing");
});

test("a contact its book no longer has goes, unless another book still has them or the home made them", async () => {
  const { rec, live } = home();
  await rec("create", "contacts", { name: "Home's Ana", email: "ana@example.com" });
  let google = [person("ana", "1"), person("bo", "1"), person("cy", "1")];
  const answers = { changes: (input) => ({ contacts: input.bookId === "contacts" ? [person("o-cy", "1", { emails: ["cy@example.com"] })] : google, nextPageToken: "", syncToken: "s" }) };
  const sync = createContactsSync({ rec, ask: provider(answers).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  await sync.link(OUTLOOK);
  google = [gone("ana"), gone("bo"), gone("cy")];
  await sync.sync(book.id);
  assert.deepEqual(live("contacts").map((contact) => contact.name), ["Home's Ana", "Person cy"]);
  assert.deepEqual(live("contact_sources").map((source) => source.external_id), ["o-cy"]);
});

test("a book reads a page at a time, its place kept; a forgotten cursor reads it all again; a refusal is its problem", async () => {
  const { rec, live } = home();
  const pages = { "": { contacts: [person("a", "1")], nextPageToken: "p2", syncToken: "" }, p2: { contacts: [person("b", "1")], nextPageToken: "", syncToken: "s1" } };
  let refuse = false;
  const { ask, asked } = provider({
    changes: (input) => {
      if (refuse) return { error: "Google said no." };
      return input.syncToken === "s1" ? { expired: true } : pages[input.pageToken];
    }
  });
  const sync = createContactsSync({ rec, ask, budget: { pages: 1, pageSize: 50 }, now: NOW });
  const { book, read } = await sync.link(GOOGLE);
  assert.deepEqual(read, { changed: 1, done: false, total: 1 });
  assert.equal(live("address_books")[0].page_cursor, "p2");
  assert.deepEqual(await sync.sync(book.id), { changed: 1, done: true, total: 2 });
  await sync.sync(book.id);
  assert.deepEqual(asked.slice(-2).map((entry) => [entry.syncToken, entry.pageToken]), [["s1", ""], ["", ""]], "expired: read again from the start");
  refuse = true;
  assert.equal((await sync.sync(book.id)).problem, "Reading Google contacts failed: Google said no. It's tried again every 15 minutes.");
  assert.equal(live("address_books")[0].problem, "Reading Google contacts failed: Google said no. It's tried again every 15 minutes.");
});

test("unlinked, nothing more is read and the contacts stay the home's", async () => {
  const { rec, live } = home();
  const sync = createContactsSync({ rec, ask: provider({ changes: { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s" } }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  assert.equal(await sync.unlink(book.id), true);
  assert.deepEqual(await sync.sync(book.id), { changed: 0, done: true, total: 0, unlinked: true });
  assert.deepEqual([live("address_books")[0].provider, live("contacts").length], ["This app", 1]);
});

test("the picker lists each account's books with how a linked one's reading stands, and names a provider it can't reach", async () => {
  const { rec } = home();
  const { ask } = provider({
    books: (input) => input,
    changes: { contacts: [person("a", "1")], nextPageToken: "more", syncToken: "" }
  });
  const answers = {
    Google: { accounts: [{ account: GOOGLE.account, books: [{ id: "contactGroups/myContacts", name: "My Contacts", count: 120, primary: true }, { id: "contactGroups/work", name: "Work", count: 12, primary: false }] }] },
    Outlook: { error: "There's no connected contacts account." }
  };
  const sync = createContactsSync({ rec, ask: (book, action, input) => (input.action === "books" ? answers[book.provider] : ask(book, action, input)), budget: { pages: 1, pageSize: 50 }, now: NOW });
  const { book } = await sync.link({ ...GOOGLE, externalId: "contactGroups/work", name: "Work" });
  assert.deepEqual(await sync.available(), {
    books: [
      { provider: "Google", account: GOOGLE.account, id: "contactGroups/myContacts", name: "My Contacts", count: 120, primary: true, linked: null, status: null },
      { provider: "Google", account: GOOGLE.account, id: "contactGroups/work", name: "Work", count: 12, primary: false, linked: book.id, status: { synced: null, problem: "", contactsIn: 1, reading: true } }
    ],
    problems: [{ provider: "Outlook", problem: "There's no connected contacts account", notAllowed: false }]
  });
});

test("a page costs the same few calls however many contacts it holds: never a call a contact", async () => {
  const callsFor = async (size) => {
    const { rec, calls } = home();
    await rec("create", "contacts", { name: "Already here", email: "p0@example.com" });
    const contacts = Array.from({ length: size }, (_, index) => person(`p${index}`, "1", { organisation: `Org ${index % 3}` }));
    await createContactsSync({ rec, ask: provider({ changes: { contacts, nextPageToken: "", syncToken: "s" } }).ask, now: NOW }).link(GOOGLE);
    return calls.length - 1;
  };
  assert.equal(await callsFor(50), await callsFor(5));
});

test("two of one page with one email are one contact, its two entries both its sources", async () => {
  const { rec, live } = home();
  const twice = { contacts: [person("x1", "1", { emails: ["sam@example.com"] }), person("x2", "1", { emails: ["sam@example.com"] })], nextPageToken: "", syncToken: "s" };
  await createContactsSync({ rec, ask: provider({ changes: twice }).ask, now: NOW }).link(GOOGLE);
  assert.equal(live("contacts").length, 1);
  assert.deepEqual(live("contact_sources").map((source) => [source.external_id, source.contact]), [["x1", live("contacts")[0].id], ["x2", live("contacts")[0].id]]);
});
