import assert from "node:assert/strict";
import test from "node:test";
import { createScriptLayers } from "../../packages/apps/src/server/scriptLayers.js";

// A linked calendar or address book is unlinked, and chosen for the home's new events or contacts (or no longer), only by
// the person who linked it or the home's owners and admins (the person's rule, 6 Dec 2026, from the security pass's
// question); anyone may sync it. A Calendars or Address books part asks through a script's host, so a part, a button and
// a job are held alike, by the run's person (scriptPeople.js `personOfRun`), never by what the script or the page sends.
// The run's records, schedule and person are stand-ins; a refusal changes nothing.

const CALENDAR_WORDS = "This calendar is linked to Google Calendar by someone else: only they, or the home's owners and admins, unlink it or " +
  "change whether the home's new events go to it.";
const BOOK_WORDS = "This address book is linked to Outlook Contacts by someone else: only they, or the home's owners and admins, unlink it " +
  "or change whether the home's new contacts go to it.";
const refused = (message) => ({ statusCode: 403, code: "apps_layer_not_yours", message });

/** A home holding `rows` ([table, row]), a run as `person` (`kind` its script's), and what it wrote and took off the schedule. */
function runAs(person, rows, kind = "action") {
  const store = { calendars: new Map(), address_books: new Map() };
  for (const [table, row] of rows) store[table].set(row.id, { ...row });
  const writes = [];
  const forgotten = [];
  const host = async (group, op, [table, ...args]) => {
    assert.equal(group, "records");
    const rowsOf = store[table];
    if (op === "get") return rowsOf.has(String(args[0])) ? { ...rowsOf.get(String(args[0])) } : null;
    if (op === "update") {
      writes.push([table, String(args[0]), args[1]]);
      Object.assign(rowsOf.get(String(args[0])), args[1]);
      return { ...rowsOf.get(String(args[0])) };
    }
    if (op === "list") {
      const chosen = /new_(events|contacts) == params\.yes/u.test(args[0].where);
      return [...rowsOf.values()].filter((row) => !chosen || row.new_events || row.new_contacts).map((row) => ({ ...row }));
    }
    return assert.fail(`no ${op}`);
  };
  const schedule = { forHome: () => ({ forget: async (id) => forgotten.push(String(id)), note: async () => {}, lease: async () => async () => {} }), address: () => "", nudge: async () => {} };
  const call = createScriptLayers({ connectedApps: { forRun: () => async () => assert.fail("no provider is asked") }, webhooks: { seal: () => "seal" }, schedule, homeZone: { zoneOf: async () => "UTC" } }).forRun({
    ctx: { options: { context: { workspace: { id: "5" } } } },
    limits: { data: 50 },
    row: { kind },
    hostWith: () => host,
    personOfRun: async () => person
  });
  return { call, writes, forgotten, store };
}

const PATS = Object.freeze({ id: "c1", name: "Family", provider: "Google", account: "pat@example.com", external_id: "family@group", linked_by: "7", new_events: false });
const BOS = Object.freeze({ id: "c2", name: "Bo's", provider: "Google", account: "bo@example.com", external_id: "bo@group", linked_by: "9", new_events: false });
const OURS = Object.freeze({ id: "c3", name: "Ours", provider: "This app", linked_by: null, new_events: false });
const PATS_BOOK = Object.freeze({ id: "b1", name: "Work", provider: "Outlook", account: "pat@work.example", external_id: "work", linked_by: "7", new_contacts: false });
const MEMBER = Object.freeze({ id: "9", name: "Bo", role: "member" });

test("a member can't unlink a calendar someone else linked, nor change whether the home's new events go to it, and nothing changes", async () => {
  const home = runAs(MEMBER, [["calendars", PATS], ["calendars", BOS]]);
  await assert.rejects(home.call("calendars", "unlink", ["c1"]), refused(CALENDAR_WORDS));
  await assert.rejects(home.call("calendars", "newEvents", ["c1"]), refused(CALENDAR_WORDS));
  home.store.calendars.get("c1").new_events = true;
  await assert.rejects(home.call("calendars", "newEvents", [""]), refused(CALENDAR_WORDS), "nor stop them going to it");
  await assert.rejects(home.call("calendars", "newEvents", ["c2"]), refused(CALENDAR_WORDS), "nor take them from it to their own");
  assert.deepEqual([home.writes, home.forgotten], [[], []]);
});

test("a member can't unlink an address book someone else linked, nor change whether the home's new contacts go to it", async () => {
  const home = runAs(MEMBER, [["address_books", PATS_BOOK]]);
  await assert.rejects(home.call("addressBooks", "unlink", ["b1"]), refused(BOOK_WORDS));
  await assert.rejects(home.call("addressBooks", "newContacts", ["b1"]), refused(BOOK_WORDS));
  assert.deepEqual([home.writes, home.forgotten], [[], []]);
});

test("a job acting for a member, and a run for no one, are refused the same way", async () => {
  await assert.rejects(runAs(MEMBER, [["calendars", PATS]], "job").call("calendars", "unlink", ["c1"]), refused(CALENDAR_WORDS));
  await assert.rejects(runAs(null, [["address_books", PATS_BOOK]]).call("addressBooks", "unlink", ["b1"]), refused(BOOK_WORDS));
});

test("the person who linked it unlinks it and chooses it for new events, and so do the home's owners and admins", async () => {
  const linker = runAs({ id: "7", role: "member" }, [["calendars", PATS]]);
  assert.deepEqual(await linker.call("calendars", "newEvents", ["c1"]), { newEvents: "c1" });
  assert.equal(await linker.call("calendars", "unlink", ["c1"]), true);
  assert.deepEqual(linker.forgotten, ["c1"]);
  for (const role of ["admin", "owner"]) {
    const manager = runAs({ id: "8", role }, [["calendars", PATS], ["address_books", PATS_BOOK]]);
    assert.deepEqual(await manager.call("calendars", "newEvents", ["c1"]), { newEvents: "c1" }, role);
    assert.deepEqual(await manager.call("calendars", "newEvents", [""]), { newEvents: null }, role);
    assert.deepEqual(await manager.call("addressBooks", "newContacts", ["b1"]), { newContacts: "b1" }, role);
    assert.equal(await manager.call("addressBooks", "unlink", ["b1"]), true, role);
    assert.equal(await manager.call("calendars", "unlink", ["c1"]), true, role);
  }
});

test("a member chooses their own linked calendar for new events when no one else's has them, and unlinks one of the home's own", async () => {
  const home = runAs(MEMBER, [["calendars", PATS], ["calendars", BOS], ["calendars", OURS]]);
  assert.deepEqual(await home.call("calendars", "newEvents", ["c2"]), { newEvents: "c2" });
  assert.deepEqual(await home.call("calendars", "newEvents", [""]), { newEvents: null });
  assert.equal(await home.call("calendars", "unlink", ["c3"]), true);
});
