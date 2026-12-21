import assert from "node:assert/strict";
import test from "node:test";
import { createScriptLayers } from "../../packages/apps/src/server/scriptLayers.js";

// What a Calendars or Address books part lists (the person's answers to the quality pass's questions, 6 Dec 2026): each
// linked calendar or book says who linked it and whether the person using the part may unlink it or choose it for new
// events or contacts (its linker, or the home's owners and admins: what the server holds them to, layerKeepers.test.js);
// and one whose provider no longer answers for the person, or whose account it no longer lists, is still listed, under
// that provider's problem or as its own account, so it can be seen and unlinked. The run's records and the providers
// are stand-ins; the person is the run's (scriptPeople.js `personOfRun`).

const NOT_ALLOWED = { error: "this app may not use it", code: "apps_connected_not_allowed" };

/** A home holding `rows` ([table, row]), the providers answering `answers(app, action)`, a part run as `person`. */
function partAs(person, rows, answers) {
  const store = { calendars: [], address_books: [] };
  for (const [table, row] of rows) store[table].push({ ...row });
  const host = async (group, op, [table, query]) => {
    assert.equal(group, "records");
    assert.equal(op, "list");
    if ((query.page || 1) > 1) return [];
    const providers = Object.values(query.params || {});
    return store[table].filter((row) => providers.includes(row.provider)).map((row) => ({ ...row }));
  };
  const schedule = { forHome: () => ({ forget: async () => {}, note: async () => {}, lease: async () => async () => {} }), address: () => "", nudge: async () => {} };
  const connectedApps = { forRun: () => async (_name, [app, action]) => answers(app, action) };
  return createScriptLayers({ connectedApps, webhooks: { seal: () => "seal" }, schedule, homeZone: { zoneOf: async () => "UTC" } }).forRun({
    ctx: { options: { context: { workspace: { id: "5" } } } },
    limits: { data: 50 },
    row: { kind: "action" },
    hostWith: () => host,
    personOfRun: async () => person
  });
}

const PATS = Object.freeze({ id: "c1", name: "Family", colour: "#9fe1e7", provider: "Google", account: "pat@example.com", external_id: "family@group", linked_by: "7", synced: "2026-12-06T08:00:00.000Z", events_in: 4 });
const BOS = Object.freeze({ id: "c2", name: "Bo's", colour: "", provider: "Google", account: "bo@example.com", external_id: "bo@group", linked_by: "9", synced: "2026-12-06T08:00:00.000Z", events_in: 2 });
const OLD = Object.freeze({ id: "c3", name: "Club", colour: "", provider: "Google", account: "club@example.com", external_id: "club@group", linked_by: null, problem: "Syncing with Google failed: no one is kept as the person who linked it: link it again. It's tried again every 15 minutes." });
const MEMBER = Object.freeze({ id: "9", role: "member" });
const status = (row, keeper) => ({
  synced: row.synced || null, live: false, problem: row.problem || "", liveProblem: "", eventsIn: Number(row.events_in || 0), newEvents: false, ...keeper
});
// The calendars are asked for by the action id the app offers apps, `calendar_info.calendars` (bug 62).
const googleLists = (...accounts) => (app, action) => {
  if (app !== "google-calendar") return app === "outlook" ? { error: "Outlook isn't connected." } : NOT_ALLOWED;
  return action === "calendar_info.calendars" ? { accounts } : null;
};

test("each linked calendar says who linked it, and whether the person using the part may unlink it: its linker, an owner or an admin", async () => {
  const both = googleLists(
    { account: "pat@example.com", calendars: [{ id: "family@group", name: "Family", access: "owner" }] },
    { account: "bo@example.com", calendars: [{ id: "bo@group", name: "Bo's", access: "owner" }] }
  );
  const { calendars } = await partAs(MEMBER, [["calendars", PATS], ["calendars", BOS]], both)("calendars", "available", []);
  assert.deepEqual(calendars.map((entry) => [entry.name, entry.status.linkedBy, entry.status.byYou, entry.status.yours]), [["Family", "7", false, false], ["Bo's", "9", true, true]]);
  const admin = await partAs({ id: "8", role: "admin" }, [["calendars", PATS]], both)("calendars", "available", []);
  assert.deepEqual(admin.calendars.map((entry) => [entry.name, entry.status?.yours ?? null]), [["Family", true], ["Bo's", null]]);
});

test("a linked calendar whose provider no longer answers is still listed under its problem, and one its account no longer lists as its own", async () => {
  const signedOut = (app) => (app === "google-calendar" ? { error: "Google Calendar isn't connected any more. Connect it again in Connect accounts, then try again." } : app === "outlook" ? { error: "Outlook isn't connected." } : NOT_ALLOWED);
  const { calendars, problems } = await partAs(MEMBER, [["calendars", PATS], ["calendars", BOS]], signedOut)("calendars", "available", []);
  const entry = (row, keeper) => ({ provider: "Google", account: row.account, id: row.external_id, name: row.name, colour: row.colour, primary: false, writable: false, linked: row.id, status: status(row, keeper) });
  assert.deepEqual([calendars, problems], [[], [
    { provider: "Google", problem: "Google Calendar isn't connected any more. Connect it again in Connect accounts, then try again", notAllowed: false, calendars: [
      entry(PATS, { linkedBy: "7", byYou: false, yours: false }),
      entry(BOS, { linkedBy: "9", byYou: true, yours: true })
    ] },
    { provider: "Outlook", problem: "Outlook isn't connected", notAllowed: false },
    { provider: "CalDAV", problem: "this app may not use it", notAllowed: true },
    { provider: "Calendar feed", problem: "this app may not use it", notAllowed: true }
  ]]);
  const onlyBo = googleLists({ account: "bo@example.com", calendars: [{ id: "bo@group", name: "Bo's", access: "owner" }] });
  const listed = await partAs(MEMBER, [["calendars", BOS], ["calendars", OLD]], onlyBo)("calendars", "available", []);
  assert.deepEqual(listed.calendars.map((each) => [each.account, each.name, each.linked, each.status.yours]), [["bo@example.com", "Bo's", "c2", true], ["club@example.com", "Club", "c3", false]]);
  assert.equal(listed.calendars[1].status.problem, OLD.problem);
});

test("a linked address book says who linked it, and is still listed under its provider's problem when that no longer answers", async () => {
  const book = { id: "b1", name: "Work", provider: "Outlook", account: "pat@work.example", external_id: "work", linked_by: "7", synced: "2026-12-06T08:00:00.000Z", contacts_in: 40, page_cursor: "" };
  const signedOut = (app) => (app === "outlook" ? { error: "Outlook isn't connected any more." } : app === "google-contacts" ? { error: "Google Contacts isn't connected." } : NOT_ALLOWED);
  const { books, problems } = await partAs(MEMBER, [["address_books", book]], signedOut)("addressBooks", "available", []);
  assert.deepEqual([books, problems.map((problem) => [problem.provider, (problem.books || []).map((each) => [each.name, each.account, each.linked, each.count, each.status])])], [[], [
    ["Google", []],
    ["Outlook", [["Work", "pat@work.example", "b1", null, { synced: book.synced, problem: "", contactsIn: 40, reading: false, newContacts: false, linkedBy: "7", byYou: false, yours: false }]]],
    ["CardDAV", []]
  ]]);
});
