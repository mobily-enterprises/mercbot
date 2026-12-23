import assert from "node:assert/strict";
import test from "node:test";
import * as carddav from "../../packages/bots/src/server/carddavApps.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";

// A CardDAV address book (plan item 12) answering what the contacts layer and the bots' contact tools ask of Google's,
// against a stand-in server (fakeDav.mjs): its address books, their contacts a page at a time by WebDAV sync, a contact
// changed only in the fields asked (the rest the person keeps there staying, the new email first), added, removed and
// found by name; never an address of another server.

const BOOK = `${DAV_HOME}contacts/`;
const vcard = (uid, lines) => ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, ...lines, "END:VCARD", ""].join("\r\n");
const KIM = vcard("kim", ["FN:Kim Broker", "N:Broker;Kim;;;", "EMAIL;TYPE=WORK:kim@brokers.example", "EMAIL:kim@home.example", "TEL;TYPE=CELL:+44 7700 900123",
  "ORG:Brokers Ltd;Sales", "TITLE:Partner", "ADR;TYPE=WORK:;;1 High St;London;;EC1;UK", "BDAY:1980-05-04", "NOTE:keep me"]);

function account() {
  const server = fakeDav({ calendars: [], books: [{ path: "contacts/", name: "Contacts" }, { path: "work/", name: "Work" }] });
  return { server, key: { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME } };
}

test("a CardDAV account's address books are its home's, by their addresses, the first its main one", async () => {
  const { key } = account();
  assert.deepEqual(await carddav.addressBooks(key), [
    { id: BOOK, name: "Contacts", count: null, primary: true },
    { id: `${DAV_HOME}work/`, name: "Work", count: null, primary: false }
  ]);
  await assert.rejects(carddav.contactChanges(key, { bookId: "https://evil.example/book/" }), {
    message: "That isn't an address book or a contact of this CardDAV account: list them, and use the ids they give."
  });
});

test("a contact's id is one contact's file: an address book's or the home's address is never removed or changed whole", async () => {
  const { key, server } = account();
  for (const contactId of [BOOK, DAV_HOME]) {
    const whole = { message: `${contactId} is a whole address book, not one contact: list its contacts, and use the ids they give.` };
    await assert.rejects(carddav.deleteContact(key, { contactId }), whole);
    await assert.rejects(carddav.updateContact(key, { contactId, changes: { name: "Gone" } }), whole);
  }
  assert.equal(server.asked.length, 0, "nothing is sent");
});

test("an address book's contacts come a page at a time, as the layer reads them; a gone one is removed", async () => {
  const { key, server } = account();
  server.put("/cal/pat/contacts/kim.vcf", KIM);
  server.put("/cal/pat/contacts/sam.vcf", vcard("sam", ["FN:Sam Lee", "N:Lee;Sam;;;"]));
  const first = await carddav.contactChanges(key, { bookId: BOOK, pageSize: 1 });
  assert.deepEqual([first.nextPageToken, first.syncToken], [`tok-1|${first.contacts.at(-1).id}`, ""], "the next page goes on after its last contact");
  const [kim] = first.contacts;
  assert.deepEqual(kim, {
    id: `${BOOK}kim.vcf`, etag: server.objects.get(`${BOOK}kim.vcf`).etag, removed: false, name: "Kim Broker", firstName: "Kim", lastName: "Broker",
    emails: ["kim@brokers.example", "kim@home.example"], phones: ["+44 7700 900123"], organisation: "Brokers Ltd", role: "Partner",
    address: "1 High St, London, EC1, UK", birthday: "1980-05-04"
  });
  const second = await carddav.contactChanges(key, { bookId: BOOK, pageToken: first.nextPageToken, pageSize: 1 });
  assert.deepEqual([second.contacts.map((contact) => contact.name), second.syncToken], [["Sam Lee"], "tok-1"]);

  server.state.changes = [{ href: `${BOOK}sam.vcf`, gone: true }];
  assert.deepEqual((await carddav.contactChanges(key, { bookId: BOOK, syncToken: "tok-1" })).contacts, [{ id: `${BOOK}sam.vcf`, etag: "", removed: true }]);
  server.state.refuseToken = "tok-0";
  assert.deepEqual(await carddav.contactChanges(key, { bookId: BOOK, syncToken: "tok-0" }), { expired: true, contacts: [], nextPageToken: "", syncToken: "" });
});

test("a contact changes only in the fields asked: the new email first, the other kept, the person's own notes untouched", async () => {
  const { key, server } = account();
  const etag = server.put("/cal/pat/contacts/kim.vcf", KIM);
  const changed = await carddav.updateContact(key, { contactId: `${BOOK}kim.vcf`, changes: { email: "kim@new.example", role: "", organisation: "Shipping Co" } });
  assert.deepEqual([changed.emails, changed.role, changed.organisation, changed.phones], [["kim@new.example", "kim@home.example"], "", "Shipping Co", ["+44 7700 900123"]]);
  assert.equal(server.asked.at(-1).ifMatch, etag);
  const stored = server.objects.get(`${BOOK}kim.vcf`).data;
  assert.match(stored, /NOTE:keep me/u);
  assert.doesNotMatch(stored, /TITLE:/u);

  const fetch = key.fetch;
  const racing = { ...key, fetch: async (url, init = {}) => (init.method === "PUT" ? new Response("", { status: 412 }) : fetch(url, init)) };
  await assert.rejects(carddav.updateContact(racing, { contactId: `${BOOK}kim.vcf`, changes: { role: "Boss" } }), {
    message: "The contact changed in the address book meanwhile: read it again, then change it."
  });
});

test("a contact removed in the address book between the read and the write isn't written back, and that is said", async () => {
  const { key, server } = account();
  server.put("/cal/pat/contacts/kim.vcf", KIM);
  // Removed there as the change is written: the change still names the version it read (If-Match).
  const removing = { ...key, fetch: async (url, init = {}) => {
    if (init.method === "PUT") server.objects.delete(String(url));
    return key.fetch(url, init);
  } };
  await assert.rejects(carddav.updateContact(removing, { contactId: `${BOOK}kim.vcf`, changes: { role: "Boss" } }), {
    message: "The contact changed in the address book meanwhile: read it again, then change it."
  });
  assert.equal(server.objects.has(`${BOOK}kim.vcf`), false, "nothing written back");
});

test("a contact is added to an address book, found by name, and removed", async () => {
  const { key, server } = account();
  const made = await carddav.createContact(key, { bookId: `${DAV_HOME}work/`, changes: { firstName: "Ada", lastName: "Lovelace", email: "ada@engines.example", phone: "+44 20 7946 0000" } });
  assert.match(made.id, new RegExp(`^${DAV_HOME}work/[0-9a-f-]{36}\\.vcf$`, "u"));
  assert.deepEqual([made.name, made.firstName, made.lastName, made.emails, made.phones], ["Ada Lovelace", "Ada", "Lovelace", ["ada@engines.example"], ["+44 20 7946 0000"]]);
  assert.deepEqual(await carddav.findContacts(key, "lovelace"), [{ name: "Ada Lovelace", emails: ["ada@engines.example"], phones: ["+44 20 7946 0000"] }]);
  assert.deepEqual(await carddav.deleteContact(key, { contactId: made.id }), { id: made.id, removed: true });
  assert.equal(server.objects.has(made.id), false);
});

test("a contact the server keeps broken is passed over: the rest of the address book still comes", async () => {
  const { key, server } = account();
  server.put("/cal/pat/contacts/kim.vcf", KIM);
  server.put("/cal/pat/contacts/broken.vcf", "BEGIN:VCARD\r\nFN:Half\r\n");
  const page = await carddav.contactChanges(key, { bookId: BOOK, pageSize: 50 });
  assert.deepEqual(page.contacts.map((contact) => contact.name), ["Kim Broker"]);
});

test("a search stops at ten people: the other address books aren't read once ten are found", async () => {
  const { key, server } = account();
  for (let index = 0; index < 12; index += 1) server.put(`/cal/pat/contacts/p${index}.vcf`, vcard(`p${index}`, [`FN:Pat ${index}`]));
  server.put("/cal/pat/work/w.vcf", vcard("w", ["FN:Pat at work"]));
  const before = server.asked.length;
  assert.equal((await carddav.findContacts(key, "Pat")).length, 10);
  assert.equal(server.asked.slice(before).filter((request) => request.method === "REPORT" && request.url.includes("/work/")).length, 0);
});

test("a birthday written without leading zeros is kept, as the day it is", async () => {
  const { key, server } = account();
  server.put("/cal/pat/contacts/b.vcf", vcard("b", ["FN:Bea", "BDAY:1990-5-3"]));
  const page = await carddav.contactChanges(key, { bookId: BOOK, pageSize: 50 });
  assert.equal(page.contacts.find((contact) => contact.name === "Bea").birthday, "1990-05-03");
});

test("a server's passing failure reading from a token is a failure, not a forgotten token: nothing is read again whole", async () => {
  const { key, server } = account();
  server.state.failToken = "tok-9";
  await assert.rejects(carddav.contactChanges(key, { bookId: BOOK, syncToken: "tok-9" }), { message: "The CardDAV server had a problem just now. Try again in a few minutes.", status: 500 });
});

// A contact added with no address book named goes in the account's main one (its first), as Google's My Contacts; the
// home holds address books, not contacts, and a server refuses one written there.
test("a contact added with no address book named goes in the main address book, never the home", async () => {
  const { key, server } = account();
  const made = await carddav.createContact(key, { changes: { name: "Bo Lee", email: "bo@example.com" } });
  assert.match(made.id, new RegExp(`^${BOOK}[0-9a-f-]{36}\\.vcf$`, "u"));
  assert.equal(server.objects.has(made.id), true);
});

// An address book's first read asks the server the same few times whatever it holds: its list of changes once and its
// contacts in one multiget a page, never a request per contact.
test("an address book's first page asks the server as often for 40 contacts as for 2", async () => {
  const asked = async (count) => {
    const { key, server } = account();
    for (let index = 0; index < count; index += 1) server.put(`/cal/pat/contacts/p${index}.vcf`, vcard(`p${index}`, [`FN:Person ${index}`]));
    const page = await carddav.contactChanges(key, { bookId: BOOK, pageSize: 50 });
    return [page.contacts.length, server.asked.map((request) => request.method)];
  };
  assert.deepEqual(await asked(2), [2, ["REPORT", "REPORT"]]);
  assert.deepEqual(await asked(40), [40, ["REPORT", "REPORT"]]);
});

// What a CardDAV server's failures say (quality pass, 2026-12-06), as CalDAV's do (caldavApps.test.js): never tsdav's or
// fetch's own words, and a failed read never answers as an empty address book.
test("a CardDAV server that turns the password down or has a problem says so; a failed search is never \"nobody found\"", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  server.put("/cal/pat/contacts/kim.vcf", KIM);
  server.state.fail = { status: 401 };
  const turnedDown = "The CardDAV server turned down this account's password, so nothing was done: it may have been changed or withdrawn. " +
    "Its details are entered again in Connect accounts.";
  await assert.rejects(carddav.addressBooks(key), { message: turnedDown });
  await assert.rejects(carddav.updateContact(key, { contactId: `${BOOK}kim.vcf`, changes: { role: "Director" } }), { message: turnedDown });
  const trouble = { message: "The CardDAV server had a problem just now. Try again in a few minutes.", status: 500 };
  server.state.fail = { report: "addressbook-query", status: 500 };
  await assert.rejects(carddav.findContacts(key, "Kim"), trouble);
  server.state.fail = { report: "addressbook-multiget", status: 500 };
  await assert.rejects(carddav.contactChanges(key, { bookId: BOOK }), trouble);
  server.state.fail = { method: "DELETE", status: 403 };
  await assert.rejects(carddav.deleteContact(key, { contactId: `${BOOK}kim.vcf` }), {
    message: "The CardDAV server doesn't let this account change that (it may be shared with it to read only), so nothing was changed."
  });
  // A search that worked and found nobody is an empty list; a contact gone is said.
  server.state.fail = null;
  assert.deepEqual(await carddav.findContacts(key, "Nobody"), []);
  await assert.rejects(carddav.updateContact(key, { contactId: `${BOOK}gone.vcf`, changes: { role: "Director" } }), {
    message: "That contact isn't in the address book any more."
  });
  server.state.fail = { method: "PUT", error: new DOMException("The operation was aborted due to timeout", "TimeoutError") };
  await assert.rejects(carddav.createContact(key, { bookId: BOOK, changes: { name: "Bea" } }), {
    message: "The CardDAV server didn't answer in time, so it isn't known whether this was done. Read it again, or look in the contacts " +
      "app, before trying it again: trying again could do it twice.",
    unsure: true
  });
});

test("a contact added to a CardDAV account with no address book is refused, and nothing is written", async () => {
  const server = fakeDav({ calendars: [], books: [] });
  const key = { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME };
  await assert.rejects(carddav.createContact(key, { changes: { name: "Bo Lee" } }), { message: "This CardDAV account has no address book to add the contact to." });
  assert.deepEqual(server.asked.map((request) => request.method), ["PROPFIND"]);
});

// A vCard must have a name (FN): one given none is named by its email, else "(no name)".
test("a contact added with no name is named by its email, else \"(no name)\"", async () => {
  const { key } = account();
  const byEmail = await carddav.createContact(key, { bookId: BOOK, changes: { email: "bo@example.com" } });
  const unnamed = await carddav.createContact(key, { bookId: BOOK, changes: { phone: "+44 20 7946 0001" } });
  assert.deepEqual([byEmail.name, unnamed.name], ["bo@example.com", "(no name)"]);
});

test("removing a contact the CardDAV server no longer has answers removed", async () => {
  const { key } = account();
  assert.deepEqual(await carddav.deleteContact(key, { contactId: `${BOOK}gone.vcf` }), { id: `${BOOK}gone.vcf`, removed: true });
});
