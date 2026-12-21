import assert from "node:assert/strict";
import test from "node:test";
import { createContactsSync } from "../../packages/apps/src/server/contactsSync.js";
import { layerAsk } from "../../packages/apps/src/server/layerAccess.js";
import { GateError, cleanValueOf } from "../../packages/apps/src/server/validate.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import carddav from "../../plugins/carddav/plugin.json" with { type: "json" };
import googleContacts from "../../plugins/google-contacts/plugin.json" with { type: "json" };
import outlook from "../../plugins/outlook/plugin.json" with { type: "json" };

/**
 * The layers' schedule (layerSchedule.js, D-254), standing in, one for each test: each calendar or book it is told of,
 * kept; each sync's lease on its link given (`held` ids are another sync's), and each lease let go of, kept.
 */
function layerSchedule() {
  const schedule = {
    noted: [],
    forgotten: [],
    held: new Set(),
    released: [],
    note: async (record) => { schedule.noted.push(String(record.id)); },
    forget: async (id) => { schedule.forgotten.push(String(id)); },
    lease: async (id) => (schedule.held.has(String(id)) ? null : async () => { schedule.released.push(String(id)); })
  };
  return schedule;
}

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
    // At most a hundred records a many-record call, as the data gate takes them (manyRecords.js MANY_MAX).
    if (operation.endsWith("Many") && args[0].length > 100) throw new Error("At most 100 records at a time.");
    const rows = tables[table];
    if (operation === "get") return rows.get(String(args[0])) ? { ...rows.get(String(args[0])) } : null;
    if (operation === "create") return make(table, args[0]);
    if (operation === "createMany") return args[0].map((values) => make(table, values));
    if (operation === "update") return { ...change(table, args[0], args[1]) };
    if (operation === "updateMany") return args[0].map(({ id, values }) => ({ ...change(table, id, values) }));
    if (operation === "markObsoleteMany") return args[0].forEach((id) => change(table, id, { obsolete: true }));
    // The where formulas the layer asks: "field == params.x", "field != params.x" or "field in params.x", joined by && and ||.
    // At most a hundred rows a read, a page at a time, as a script's records.list and the layer's reads answer.
    const { where, params, limit, sort, page = 1 } = args[0];
    const size = Math.min(limit || 100, 100);
    const holds = (row, condition) => {
      const [, field, operator, name] = /(\w+) (==|!=|in) params\.(\w+)/u.exec(condition);
      if (operator === "in") return params[name].includes(row[field]);
      return operator === "==" ? String(row[field]) === String(params[name]) : String(row[field] ?? "") !== String(params[name]);
    };
    const matches = (row) => !row.obsolete && where.slice(1).split("||").some((either) => either.split("&&").every((condition) => holds(row, condition)));
    const found = [...rows.values()].filter(matches);
    if (sort) found.sort((x, y) => String(x[sort] ?? "").localeCompare(String(y[sort] ?? "")));
    return found.slice((page - 1) * size, page * size).map((row) => ({ ...row }));
  };
  const live = (table) => [...tables[table].values()].filter((row) => !row.obsolete);
  return { tables, rec, calls, live };
}

/**
 * A provider answering each contacts_info action (`contacts_info.books`, `contacts_info.changes`, as the connected apps
 * take them) from `answers` (a function per action), every request kept with its tool (`via`) and action.
 */
function provider(answers) {
  const asked = [];
  const ask = async (book, actionId, input) => {
    const [via, action] = actionId.split(".");
    asked.push({ provider: book.provider, account: book.account, via, ...(action ? { action } : {}), ...input });
    const answer = answers[action || via];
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
  const { book, read } = await createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW }).link(GOOGLE);
  assert.deepEqual(read, { changed: 2, done: true, total: 2 });
  assert.deepEqual(asked.map((entry) => [entry.account, entry.bookId, entry.syncToken]), [[GOOGLE.account, "contactGroups/myContacts", ""]]);
  const [acme] = live("organisations");
  assert.deepEqual(live("organisations").map((organisation) => organisation.name), ["Acme"]);
  assert.deepEqual(live("contacts").map((contact) => [contact.name, contact.email, contact.organisation, contact.role]), [
    ["Person a", "a@example.com", acme.id, "Buyer"],
    ["Person b", "b@example.com", acme.id, ""]
  ]);
  assert.deepEqual(live("contact_sources").map((source) => [source.external_id, source.address_book, source.contact]), [["a", book.id, live("contacts")[0].id], ["b", book.id, live("contacts")[1].id]]);
  assert.deepEqual([live("address_books")[0].cursor, live("address_books")[0].contacts_in, live("address_books")[0].synced], ["s1", 2, "2030-03-01T09:00:00.000Z"]);
});

// The owner, 4 Dec: "we should not fuck with 'merged view' and show them as two different contacts".
test("each book's entry is a contact of its own: never merged with one the home added, nor with another book's", async () => {
  const { rec, live } = home();
  await rec("create", "contacts", { name: "Ana (from the shop)", email: "ana@example.com" });
  const ana = { contacts: [person("x", "1", { name: "Ana Ruiz", emails: ["ana@example.com"] }), person("y", "1", { name: "Ana R.", emails: ["ana@example.com"] })], nextPageToken: "", syncToken: "s" };
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: ana }).ask, now: NOW });
  await sync.link(GOOGLE);
  await sync.link(OUTLOOK);
  assert.deepEqual(live("contacts").map((contact) => contact.name), ["Ana (from the shop)", "Ana Ruiz", "Ana R.", "Ana Ruiz", "Ana R."]);
  assert.equal(new Set(live("contact_sources").map((source) => source.contact)).size, 4, "one source each");
});

test("a change in its book comes in to its contact; a version already kept changes nothing", async () => {
  const { rec, live } = home();
  let contacts = [person("ana", "1"), person("bo", "1")];
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: () => ({ contacts, nextPageToken: "", syncToken: "s" }) }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  contacts = [person("ana", "2", { name: "Ana Changed" }), person("bo", "1")];
  assert.equal((await sync.sync(book.id)).changed, 1);
  assert.deepEqual(live("contacts").map((contact) => contact.name), ["Ana Changed", "Person bo"]);
  assert.deepEqual(live("contact_sources").map((source) => source.version), ["2", "1"]);
  assert.equal((await sync.sync(book.id)).changed, 0);
});

test("a contact its book no longer has is put away with its source; the rest stay", async () => {
  const { rec, live } = home();
  await rec("create", "contacts", { name: "Home's own" });
  let contacts = [person("ana", "1"), person("bo", "1")];
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: () => ({ contacts, nextPageToken: "", syncToken: "s" }) }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  contacts = [gone("ana")];
  await sync.sync(book.id);
  assert.deepEqual(live("contacts").map((contact) => contact.name), ["Home's own", "Person bo"]);
  assert.deepEqual(live("contact_sources").map((source) => source.external_id), ["bo"]);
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
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask, budget: { pages: 1, pageSize: 50 }, now: NOW });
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
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s" } }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  assert.equal(await sync.unlink(book.id), true);
  assert.deepEqual(await sync.sync(book.id), { changed: 0, done: true, total: 0, unlinked: true });
  assert.deepEqual([live("address_books")[0].provider, live("contacts").length], ["This app", 1]);
});

test("a book unlinked and linked again is taken up again: its contacts keep their sources, never a second copy of each", async () => {
  const { rec, live } = home();
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: { contacts: [person("a", "1"), person("b", "1")], nextPageToken: "", syncToken: "s" } }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  await sync.unlink(book.id);
  const again = await sync.link(GOOGLE);
  assert.deepEqual([again.book.id, again.book.provider], [book.id, "Google"]);
  assert.deepEqual(again.read, { changed: 2, done: true, total: 2 }, "each read again as it is there");
  assert.deepEqual([live("address_books").length, live("contacts").length, live("contact_sources").length], [1, 2, 2]);
});

test("the picker lists each account's books with how a linked one's reading stands, and names a provider it can't reach", async () => {
  const { rec } = home();
  const { ask } = provider({
    books: (input) => input,
    changes: { contacts: [person("a", "1")], nextPageToken: "more", syncToken: "" }
  });
  const answers = {
    Google: { accounts: [{ account: GOOGLE.account, books: [{ id: "contactGroups/myContacts", name: "My Contacts", count: 120, primary: true }, { id: "contactGroups/work", name: "Work", count: 12, primary: false }] }] },
    Outlook: { error: "There's no connected contacts account." },
    // Every kind of address book is offered: one the app may not use yet is named as such.
    CardDAV: { error: "this app may not use carddav", code: "apps_connected_not_allowed" }
  };
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: (book, action, input) => (action === "contacts_info.books" ? answers[book.provider] : ask(book, action, input)), budget: { pages: 1, pageSize: 50 }, now: NOW });
  const { book } = await sync.link({ ...GOOGLE, externalId: "contactGroups/work", name: "Work" });
  assert.deepEqual(await sync.available(), {
    books: [
      { provider: "Google", account: GOOGLE.account, id: "contactGroups/myContacts", name: "My Contacts", count: 120, primary: true, linked: null, status: null },
      { provider: "Google", account: GOOGLE.account, id: "contactGroups/work", name: "Work", count: 12, primary: false, linked: book.id, status: { synced: null, problem: "", contactsIn: 1, reading: true, newContacts: false } }
    ],
    problems: [
      { provider: "Outlook", problem: "There's no connected contacts account", notAllowed: false },
      { provider: "CardDAV", problem: "this app may not use carddav", notAllowed: true }
    ]
  });
});

// The quality pass (2026-12-06): a fresh Contacts app named only Google and Outlook, never CardDAV, which links too.
test("a picker the app may use no address book from names every kind of address book as not allowed yet: Google, Outlook and CardDAV", async () => {
  const { rec } = home();
  const ask = async (book) => ({ error: `this app may not use ${book.provider}.`, code: "apps_connected_not_allowed" });
  assert.deepEqual(await createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW }).available(), {
    books: [],
    problems: ["Google", "Outlook", "CardDAV"].map((provider) => ({ provider, problem: `this app may not use ${provider}`, notAllowed: true }))
  });
});

// Bug 71: Address books said Google Contacts "has no action \"contacts_info\" that apps can use" beside Connect, on a home
// whose Google Contacts was connected. A refusal on Mercbot's side is marked so, and the part offers no Connect.
test("a picker names a refusal on Mercbot's side as such, apart from a missing account", async () => {
  const { rec } = home();
  const refusals = {
    Google: { error: "Google Contacts has no action \"contacts_info\" that apps can use.", code: "apps_connected_no_action" },
    Outlook: { error: "Outlook couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later.", code: "apps_connected_failed" },
    CardDAV: { error: "No CardDAV contacts account is connected yet: one is added in Connect accounts.", code: "apps_connected_not_connected" }
  };
  const ask = async (book) => refusals[book.provider];
  assert.deepEqual((await createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW }).available()).problems, [
    { provider: "Google", problem: "Google Contacts has no action \"contacts_info\" that apps can use", notAllowed: false, mercbotSide: true },
    { provider: "Outlook", problem: "Outlook couldn't be used just now: something went wrong on Mercbot's side, and it's in the server's log. Try again later", notAllowed: false, mercbotSide: true },
    { provider: "CardDAV", problem: "No CardDAV contacts account is connected yet: one is added in Connect accounts", notAllowed: false }
  ]);
});

test("a page costs the same few calls however many contacts it holds: never a call a contact", async () => {
  const callsFor = async (size) => {
    const { rec, calls } = home();
    await rec("create", "contacts", { name: "Already here", email: "p0@example.com" });
    const contacts = Array.from({ length: size }, (_, index) => person(`p${index}`, "1", { organisation: `Org ${index % 3}` }));
    await createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: { contacts, nextPageToken: "", syncToken: "s" } }).ask, now: NOW }).link(GOOGLE);
    return calls.length - 1;
  };
  assert.equal(await callsFor(50), await callsFor(5));
});

// D-253: a linked contact changes in its book first, and here only once the book took it.
test("a page of more than a hundred contacts finds every one's source and organisation: changed again, none is made twice", async () => {
  const { rec, live } = home();
  const page = (etag) => Array.from({ length: 150 }, (_, index) => person(`p${index}`, etag, { organisation: `Org ${index}` }));
  let etag = "1";
  const { ask } = provider({ changes: () => ({ contacts: page(etag), nextPageToken: "", syncToken: `s${etag}` }) });
  const layer = createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW });
  const { book } = await layer.link(GOOGLE);
  etag = "2";
  assert.deepEqual(await layer.sync(book.id), { changed: 150, done: true, total: 150 });
  assert.deepEqual([live("contacts").length, live("contact_sources").length, live("organisations").length], [150, 150, 150]);
  assert.deepEqual(new Set(live("contact_sources").map((source) => source.version)), new Set(["2"]));
});

test("a linked contact changes in its book first, here once it took it; refused or waiting, nothing changes here", async () => {
  const { rec, live } = home();
  const asked = [];
  let answer = { status: "done", result: { id: "a", etag: "2" } };
  const changes = { contacts: [person("a", "1", { organisation: "Acme" })], nextPageToken: "", syncToken: "s" };
  const ask = async (book, action, input) => (action.startsWith("contact_change.") ? (asked.push([book.provider, action, input]), answer) : provider({ changes }).ask(book, action, input));
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW });
  await sync.link(GOOGLE);
  const [ana] = live("contacts");
  const [acme] = live("organisations");
  assert.deepEqual(await sync.changeContact(ana.id, { phone: "+34 700", organisation: acme.id }), { notify: "Changed here and in Google Contacts.", changed: true });
  assert.deepEqual(asked, [["Google", "contact_change.change", { contactId: "a", bookId: "contactGroups/myContacts", contact: "Person a", changes: { phone: "+34 700", organisation: "Acme" } }]]);
  assert.deepEqual([live("contacts")[0].phone, live("contact_sources")[0].version], ["+34 700", "2"]);
  answer = { error: "Request had insufficient authentication scopes." };
  assert.deepEqual(await sync.changeContact(ana.id, { phone: "+34 800" }), {
    notify: "Google Contacts didn't take the change, so nothing changed: Request had insufficient authentication scopes.", waiting: false
  });
  answer = { status: "waiting_for_approval" };
  assert.deepEqual(await sync.changeContact(ana.id, { phone: "+34 800" }), {
    notify: "Google Contacts is waiting for your yes, so nothing has changed here yet: it shows here once it has it.", waiting: true
  });
  assert.equal(live("contacts")[0].phone, "+34 700", "nothing changed here");
  answer = { status: "done", result: { id: "a", removed: true } };
  assert.deepEqual(await sync.removeContact(ana.id), { notify: "Removed.", removed: true });
  assert.deepEqual([asked.at(-1)[1], live("contact_sources")[0].external_id], ["contact_change.remove", ""]);
  assert.deepEqual(await sync.changeContact(ana.id, { phone: "+34 900" }), { notify: "Changed.", changed: true }, "no longer linked: here alone");
});

test("a change the book took but the home refused keeps the source's version, so the next sync brings the book's change in", async () => {
  const { rec, live } = home();
  let changes = { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s" };
  const ask = async (book, action, input) => (action.startsWith("contact_change.") ? { status: "done", result: { id: "a", etag: "2" } } : provider({ changes }).ask(book, action, input));
  // An app's rule on contacts refuses the phone, after the book took it.
  const refusing = async (operation, table, ...args) => {
    if (operation === "update" && table === "contacts" && args[1].phone === "+34 000") throw new Error("A rule refused this save.");
    return rec(operation, table, ...args);
  };
  const sync = createContactsSync({ schedule: layerSchedule(), rec: refusing, ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  const [ana] = live("contacts");
  await assert.rejects(sync.changeContact(ana.id, { phone: "+34 000" }), { message: "A rule refused this save." });
  assert.equal(live("contact_sources")[0].version, "1", "the version the contact here still has");
  changes = { contacts: [person("a", "2", { phones: ["+34 111"] })], nextPageToken: "", syncToken: "s2" };
  await sync.sync(book.id);
  assert.equal(live("contacts")[0].phone, "+34 111", "the book's change comes in, never left out by a version it didn't bring");
});

// Contacts and CRM show a contact's source badge by the start of its "Comes from" (Google, Outlook or CardDAV), which an
// account's own words start with an app's name only when several contacts apps are allowed for the call.
test("where a contact comes from always starts with its provider, whatever its account's words start with", async () => {
  const { rec, live } = home();
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s" } }).ask, now: NOW });
  await sync.link({ ...GOOGLE, account: "pat@example.com" });
  await sync.link({ ...OUTLOOK, account: "Work · pat@work.example" });
  await sync.link({ provider: "CardDAV", account: "pat at dav.example", externalId: "https://dav.example/book/", name: "Family" });
  await sync.link(GOOGLE);
  assert.deepEqual(live("contacts").map((contact) => contact.comes_from), [
    "Google Contacts: pat@example.com · My Contacts",
    "Outlook: pat@work.example · Contacts",
    "CardDAV: pat at dav.example · Family",
    "Google Contacts: pat@example.com · My Contacts"
  ]);
});

test("a sync of a book another sync holds reads nothing and changes nothing, and a sync lets go of its lease", async () => {
  const { rec, live } = home();
  const { ask, asked } = provider({ changes: { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s" } });
  const schedule = layerSchedule();
  const sync = createContactsSync({ schedule, rec, ask, now: NOW });
  // What the test let go of, the link's claim (linking:…) by its kind.
  const letGo = () => schedule.released.map((id) => (id.startsWith("linking:") ? "linking" : id));
  const { book } = await sync.link(GOOGLE);
  assert.deepEqual(letGo(), ["linking", book.id], "the link let go of its claim, and its own read of its lease, once each");
  const before = JSON.stringify(live("address_books"));
  schedule.held.add(book.id);
  try {
    assert.deepEqual(await sync.sync(book.id), { changed: 0, done: false, total: 1, busy: true });
  } finally {
    schedule.held.delete(book.id);
  }
  assert.deepEqual(letGo(), ["linking", book.id], "nor let go of the other sync's lease");
  assert.equal(asked.length, 1, "nothing asked of Google");
  assert.equal(JSON.stringify(live("address_books")), before, "nothing written");
});

test("after the book forgot its place, the whole read again puts away the contacts it no longer has", async () => {
  const { rec, live } = home();
  let answer = { contacts: [person("a", "1"), person("b", "1")], nextPageToken: "", syncToken: "s1" };
  const changes = (input) => (input.syncToken === "s1" ? { expired: true } : answer);
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  answer = { contacts: [person("a", "1")], nextPageToken: "p2", syncToken: "" };
  await sync.sync(book.id, { pages: 1 });
  assert.equal(live("contacts").length, 2, "nothing put away before the whole read ends");
  answer = { contacts: [], nextPageToken: "", syncToken: "s2" };
  await sync.sync(book.id, { pages: 1 });
  assert.deepEqual([live("contacts").map((contact) => contact.name), live("contact_sources").map((source) => source.external_id)], [["Person a"], ["a"]]);
});

// A book of thousands loses many contacts while its place is forgotten (or while it's unlinked): the whole read that
// follows puts away every one it didn't bring again, a hundred a call as the data gate takes them, at any number.
test("a whole read that finds more than a hundred contacts gone puts every one away, a hundred a call", async () => {
  const { rec, live, calls } = home();
  const everyone = Array.from({ length: 150 }, (_, index) => person(`p${index}`, "1"));
  const pages = { "": "p50", p50: "p100", p100: "" };
  let left = everyone;
  const changes = (input) => {
    if (input.syncToken === "s1") return { expired: true };
    const from = Number(String(input.pageToken).slice(1)) || 0;
    return { contacts: left.slice(from, from + 50), nextPageToken: pages[input.pageToken] ?? "", syncToken: pages[input.pageToken] ? "" : "s1" };
  };
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes }).ask, budget: { pages: 4, pageSize: 50 }, now: NOW });
  const { book, read } = await sync.link(GOOGLE);
  assert.deepEqual([read, live("contacts").length], [{ changed: 150, done: true, total: 150 }, 150]);
  left = everyone.slice(0, 10);
  const before = calls.length;
  assert.deepEqual(await sync.sync(book.id), { changed: 150, done: true, total: 10 }, "the ten read again, and the 140 gone");
  assert.deepEqual([live("contacts").length, live("contact_sources").length, live("address_books")[0].cursor], [10, 10, "s1"]);
  const putAway = calls.slice(before).filter(([operation]) => operation === "markObsoleteMany");
  assert.deepEqual(putAway, [["markObsoleteMany", "contact_sources"], ["markObsoleteMany", "contact_sources"], ["markObsoleteMany", "contacts"], ["markObsoleteMany", "contacts"]]);
});

// D-253: a new contact goes to the one address book chosen for new contacts, there first.
test("a new contact is made in the book chosen for new contacts, there first; with none chosen it stays here", async () => {
  const { rec, live } = home();
  const asked = [];
  let answer = { status: "done", result: { id: "people/c9", etag: "n1" } };
  const changes = { contacts: [], nextPageToken: "", syncToken: "s" };
  const ask = async (book, action, input) => (action.startsWith("contact_change.") ? (asked.push([book.provider, action, input]), answer) : provider({ changes }).ask(book, action, input));
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW });
  const google = (await sync.link(GOOGLE)).book;
  const outlook = (await sync.link(OUTLOOK)).book;
  assert.equal(await sync.makeThere({ name: "Bo" }), null, "none chosen: the home's own");
  await sync.chooseNewContacts(outlook.id);
  await sync.chooseNewContacts(google.id);
  assert.deepEqual(live("address_books").map((book) => [book.name, Boolean(book.new_contacts)]), [["My Contacts", true], ["Contacts", false]], "one at a time");
  const made = await sync.makeThere({ name: "Bo", email: "bo@example.com" });
  assert.deepEqual([made.book.id, made.externalId, made.version], [google.id, "people/c9", "n1"]);
  assert.deepEqual(asked.at(-1), ["Google", "contact_change.add", { bookId: "contactGroups/myContacts", contact: "Bo", changes: { name: "Bo", email: "bo@example.com" } }]);
  answer = { error: "Request had insufficient authentication scopes." };
  assert.equal((await sync.makeThere({ name: "Cy" })).notify, "Google Contacts didn't take the new contact, so nothing was added: Request had insufficient authentication scopes.");
});

test("the picker shows every linked address book as linked, past the first hundred", async () => {
  const { rec } = home();
  const ids = Array.from({ length: 120 }, (_, index) => `contactGroups/g${index}`);
  for (const id of ids) await rec("create", "address_books", { name: id, provider: "Google", account: GOOGLE.account, external_id: id });
  const ask = async (book) => (book.provider === "Google"
    ? { accounts: [{ account: GOOGLE.account, books: ids.map((id) => ({ id, name: id, count: 1 })) }] }
    : { error: "no account", code: "apps_connected_not_allowed" });
  const { books } = await createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW }).available();
  assert.deepEqual(books.filter((entry) => !entry.linked).map((entry) => entry.id), []);
});

test("a CardDAV book is named as what it is when reading or changing it fails, never as Google's", async () => {
  const { rec } = home();
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: async () => ({ error: "Forbidden." }), now: NOW });
  const book = await rec("create", "address_books", { name: "Friends", provider: "CardDAV", account: "pat at dav.example", external_id: "https://dav.example/ab/" });
  assert.equal((await sync.sync(book.id)).problem, "Reading the CardDAV address book failed: Forbidden. It's tried again every 15 minutes.");
});

test("a book's count is its contacts: a change, or the whole book read again after its place expired, never adds them twice", async () => {
  const { rec, tables } = home();
  let answer = { expired: false, contacts: [person("a", "1"), person("b", "1"), person("c", "1")], nextPageToken: "", syncToken: "s1" };
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: (input) => (input.syncToken === "gone" ? { expired: true } : answer) }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  const count = () => tables.address_books.get(String(book.id)).contacts_in;
  assert.equal(count(), 3);
  answer = { expired: false, contacts: [person("a", "2", { name: "Ana" }), person("d", "1")], nextPageToken: "", syncToken: "s2" };
  await sync.sync(book.id);
  assert.equal(count(), 4, "one changed, one new");
  answer = { expired: false, contacts: [{ ...person("b", "2"), removed: true }], nextPageToken: "", syncToken: "s3" };
  await sync.sync(book.id);
  assert.equal(count(), 3, "one gone");
  tables.address_books.get(String(book.id)).cursor = "gone";
  answer = { expired: false, contacts: [person("a", "2", { name: "Ana" }), person("c", "1"), person("d", "1")], nextPageToken: "", syncToken: "s4" };
  await sync.sync(book.id);
  assert.equal(count(), 3, "read whole again, each counted once");
});

// The quality pass (2026-12-06): a real address book holds values the home's fields refuse (an email that isn't an
// address, a birthday that isn't a day), and an app's rule may refuse a contact; the book keeps coming in, or says why.
/** The home's contacts as the data gate checks them: an email must be an address, a birthday a day (validate.js). */
const checked = (rec) => async (operation, table, ...args) => {
  if (table === "contacts" && ["createMany", "updateMany"].includes(operation)) {
    for (const entry of args[0]) {
      const values = operation === "createMany" ? entry : entry.values;
      cleanValueOf({ label: "Email", type: "email" }, values.email);
      cleanValueOf({ label: "Birthday", type: "date" }, values.birthday);
    }
  }
  return rec(operation, table, ...args);
};

test("a contact whose email isn't an address comes in with the first one that is, or none, and a birthday that isn't a day stays empty", async () => {
  const { rec, live } = home();
  const contacts = [
    person("a", "1", { emails: ["Pat Smith (work)", "pat@example.com"] }),
    person("b", "1", { emails: ["bo at home"], birthday: "1990-02-30" }),
    person("c", "1", { birthday: "1980-05-04" })
  ];
  const sync = createContactsSync({ schedule: layerSchedule(), rec: checked(rec), ask: provider({ changes: { contacts, nextPageToken: "", syncToken: "s1" } }).ask, now: NOW });
  const { read } = await sync.link(GOOGLE);
  assert.deepEqual(read, { changed: 3, done: true, total: 3 });
  assert.deepEqual(live("contacts").map((contact) => [contact.name, contact.email, contact.birthday]), [
    ["Person a", "pat@example.com", null],
    ["Person b", "", null],
    ["Person c", "c@example.com", "1980-05-04"]
  ]);
});

test("a page of contacts the home won't take (an app's rule) is the book's problem in words, kept on its row, never a failed sync", async () => {
  const { rec, tables } = home();
  const refusing = async (operation, table, ...args) => {
    if (operation === "createMany" && table === "contacts") throw new GateError(400, "Phone: the CRM app wants a phone for every contact.", { code: "apps_rule_refused" });
    return rec(operation, table, ...args);
  };
  const sync = createContactsSync({ schedule: layerSchedule(), rec: refusing, ask: provider({ changes: { contacts: [person("a", "1")], nextPageToken: "", syncToken: "s1" } }).ask, now: NOW });
  const { book, read } = await sync.link(GOOGLE);
  const words = "Reading Google contacts stopped: the home didn't take one of its contacts (Phone: the CRM app wants a phone for every contact). It's tried again every 15 minutes.";
  assert.deepEqual(read, { changed: 0, done: false, total: 0, problem: words });
  const kept = tables.address_books.get(String(book.id));
  assert.deepEqual([kept.problem, kept.cursor, kept.synced ?? null], [words, "", null], "its place is kept, so the next turn tries the page again");
});

test("new contacts go only to a book still linked: one unlinked meanwhile is refused in words", async () => {
  const { rec } = home();
  const sync = createContactsSync({ schedule: layerSchedule(), rec, ask: provider({ changes: { contacts: [], nextPageToken: "", syncToken: "s1" } }).ask, now: NOW });
  const { book } = await sync.link(GOOGLE);
  await sync.unlink(book.id);
  await assert.rejects(sync.chooseNewContacts(book.id), { message: "That address book isn't linked any more, so new contacts can't go to it." });
});

// The same fault as Link calendars' (tutorial bug 62): the layer asked the connected apps for an action none of them
// offers, so a connected Google Contacts' address books were never listed. Here through the real runner
// (appConnected.js), as homeLayers.js wires it, with Google's API standing in and only Google Contacts connected.
test("the picker lists a connected Google Contacts' address books through the connected accounts, and names the others not connected", async (context) => {
  const catalogue = [googleContacts, outlook, carddav];
  const connected = createAppConnected({
    integrations: {
      app: (id) => catalogue.find((entry) => entry.id === id) || null,
      appName: (id) => catalogue.find((entry) => entry.id === id)?.name || id,
      toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["google-contacts"] }),
      reachableAccounts: async () => [{ id: "4", pluginId: "google-contacts", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
      connections: { accessToken: async () => accessOf("k") },
      connectors: { apps: () => [] }
    },
    profiles: { findById: async () => ({ email: "pat@example.com" }) },
    env: { APP_ENV: "test", APP_PUBLIC_URL: "https://copy.test/" },
    records: { work: null, bots: null, turns: null },
    apps: null,
    approvals: { decide: async () => "allow" }
  });
  routeFetch(context, {
    "/contactGroups": [200, { contactGroups: [{ resourceName: "contactGroups/myContacts", formattedName: "My Contacts", memberCount: 3, groupType: "SYSTEM_CONTACT_GROUP" }] }]
  });
  const systemContext = () => ({ forWorkspace: (workspaceId, { actorId }) => ({ workspaceId, actor: { id: actorId } }) });
  const ask = layerAsk({ connected: () => connected, systemContext }, {
    workspaceId: "1",
    actorOf: () => "7",
    providers: { Google: "google-contacts", Outlook: "outlook", CardDAV: "carddav" },
    personAsked: true,
    missing: "no one is named to link it as"
  });
  const { rec } = home();
  const notConnected = (provider, name) => ({ provider, problem: `No ${name} account is connected yet: one is added in Connect accounts`, notAllowed: false });
  assert.deepEqual(await createContactsSync({ schedule: layerSchedule(), rec, ask, now: NOW }).available(), {
    books: [{ provider: "Google", account: "Google Contacts: pat@example.com", id: "contactGroups/myContacts", name: "My Contacts", count: 3, primary: true, linked: null, status: null }],
    problems: [notConnected("Outlook", "Outlook"), notConnected("CardDAV", "CardDAV contacts")]
  });
});
