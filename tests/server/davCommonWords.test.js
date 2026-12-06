import assert from "node:assert/strict";
import test from "node:test";
import * as caldav from "../../packages/bots/src/server/caldavApps.js";
import * as carddav from "../../packages/bots/src/server/carddavApps.js";
import { ConnectedAppError } from "../../packages/bots/src/server/connectedApps.js";
import { davTrouble } from "../../packages/bots/src/server/davCommon.js";
import { DAV_HOME, fakeDav } from "../support/fakeDav.mjs";

// What CalDAV and CardDAV share (davCommon.js), against the stand-in server (fakeDav.mjs): a server's refusals and the
// trouble reaching it said in Mercbot's words, never tsdav's or fetch's; a sync token the server forgot (403, 409 or 410)
// read as expired, while a refusal with no token is said; and a page token an older Mercbot kept (an offset) still
// going on where it left off.

const BOOK = `${DAV_HOME}contacts/`;
const vcard = (uid, name) => ["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, `FN:${name}`, "END:VCARD", ""].join("\r\n");

function account(options = { calendars: [{ path: "family/", name: "Family" }], books: [{ path: "contacts/", name: "Contacts" }] }) {
  const server = fakeDav(options);
  return { server, key: { token: "Basic cGF0OmFwcA==", fetch: server.fetch, api: DAV_HOME } };
}

/**
 * The server's fetch, but a sync whose request holds `asked` (its token, `<d:sync-token>tok-0<`, or none,
 * `<d:sync-token/>`) answered `status` for the collection itself, as a server refuses it.
 */
function refusingSync(server, asked, status) {
  return async (url, init = {}) => {
    const body = String(init.body || "");
    if (init.method === "REPORT" && body.includes("sync-collection") && body.includes(asked)) {
      const xml = `<?xml version="1.0" encoding="utf-8"?><d:multistatus xmlns:d="DAV:"><d:response><d:href>${new URL(url).pathname}</d:href>` +
        `<d:status>HTTP/1.1 ${status} Refused</d:status></d:response></d:multistatus>`;
      return new Response(xml, { status: 207, headers: { "content-type": "application/xml; charset=utf-8" } });
    }
    return server.fetch(url, init);
  };
}

test("a DAV server that won't let the account read something says so, and that nothing was read", async () => {
  const { key, server } = account();
  server.state.fail = { status: 403 };
  await assert.rejects(caldav.listCalendars(key), { message: "The CalDAV server doesn't let this account read that, so nothing was read.", status: 403 });
  await assert.rejects(carddav.addressBooks(key), { message: "The CardDAV server doesn't let this account read that, so nothing was read.", status: 403 });
});

test("an address book the CardDAV server no longer has is said gone, with how to find the ones there", async () => {
  const { key, server } = account();
  server.state.fail = { report: "addressbook-query", status: 404 };
  await assert.rejects(carddav.findContacts(key, "Kim"), {
    message: "That address book isn't on the CardDAV server any more: list them again, and use the ids they give.",
    status: 404
  });
});

test("any other refusal from a DAV server names the status it answered", async () => {
  const { key, server } = account();
  server.state.fail = { status: 400 };
  await assert.rejects(caldav.listCalendars(key), { message: "The CalDAV server refused this (it answered 400).", status: 400 });
});

test("a DAV server whose address now leads into a private network says so in words, the detail in the log", async (context) => {
  const warned = context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  server.state.fail = { error: Object.assign(new Error("dav.example is a private network address"), { code: "PRIVATE_ADDRESS" }) };
  await assert.rejects(caldav.listCalendars(key), {
    message: "The CalDAV server's address now leads into a private network, so Mercbot doesn't reach it."
  });
  assert.deepEqual(warned.mock.calls.map((call) => call.arguments.join(" ")), [
    "The CalDAV server dav.example failed: PRIVATE_ADDRESS dav.example is a private network address"
  ]);
});

test("a DAV answer past the most Mercbot reads says it was left unread, in Mercbot's words", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  // As davCredentials.js cappedFetch fails an answer past its cap: coded, with the most it holds.
  server.state.fail = { error: Object.assign(new Error("dav.example sent more than 8 MB in one answer"), { code: "integrations_answer_too_big", most: 8 }) };
  await assert.rejects(carddav.addressBooks(key), { message: "The CardDAV server sent more in one answer than Mercbot reads, so it was left unread." });
});

test("a DAV answer tsdav couldn't read says to try again in a few minutes, never tsdav's words", (context) => {
  context.mock.method(console, "warn", () => {});
  const library = davTrouble(new Error("Collection query failed: 500 . Raw response: <html>oops</html>"), "CalDAV", { host: "dav.example" });
  assert.deepEqual([library instanceof ConnectedAppError, library.message], [true, "The CalDAV server gave an answer Mercbot couldn't read just now. Try again in a few minutes."]);
});

test("a DAV request refused in Mercbot's own words (a redirect to plain http) passes those words on", async (context) => {
  context.mock.method(console, "warn", () => {});
  const { key, server } = account();
  const words = "dav.example named a plain http address, so Mercbot sends it nothing: the server must use https.";
  server.state.fail = { error: Object.assign(new Error(words), { code: "integrations_dav_not_https" }) };
  const refused = await caldav.listCalendars(key).catch((error) => error);
  assert.deepEqual([refused instanceof ConnectedAppError, refused.message], [true, words]);
});

test("a sync token the server forgot, refused as 409 or 410, reads the collection as expired", async () => {
  for (const status of [409, 410]) {
    const { key, server } = account();
    server.put("/cal/pat/contacts/kim.vcf", vcard("kim", "Kim Broker"));
    const forgot = { ...key, fetch: refusingSync(server, "<d:sync-token>tok-0<", status) };
    assert.deepEqual(await carddav.contactChanges(forgot, { bookId: BOOK, syncToken: "tok-0" }), { expired: true, contacts: [], nextPageToken: "", syncToken: "" }, String(status));
  }
});

test("a collection refused whole with no sync token is the server's refusal, never read as expired", async () => {
  const { key, server } = account();
  const refusing = { ...key, fetch: refusingSync(server, "<d:sync-token/>", 409) };
  await assert.rejects(carddav.contactChanges(refusing, { bookId: BOOK }), { message: "The CardDAV server refused this (it answered 409).", status: 409 });
});

test("a page token an older Mercbot kept, an offset, goes on after that many members", async () => {
  const { key, server } = account();
  for (const name of ["a", "b", "c"]) server.put(`/cal/pat/contacts/${name}.vcf`, vcard(name, `Person ${name}`));
  const page = await carddav.contactChanges(key, { bookId: BOOK, pageToken: "tok-1|1", pageSize: 1 });
  assert.deepEqual([page.contacts.map((contact) => contact.name), page.nextPageToken, page.syncToken], [["Person b"], `tok-1|${BOOK}b.vcf`, ""]);
});
