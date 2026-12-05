import assert from "node:assert/strict";
import test from "node:test";
import { createLayerLocks } from "../../packages/apps/src/server/layerLocks.js";

// Where a linked calendar's or address book's reading stands (its cursor and page position) and its live notices' channel
// are handed to its provider as the person who linked it (layerSchedule.js, layerWrites.js). For Outlook they are Graph
// addresses (microsoftApps.js calendarChanges, contactChanges): a member who set one by hand ("/events", "/contacts")
// would have the layer read the linker's other calendars, or every contact of a book linked as one group, into the
// home. So they are the layer's, as what links it is (D-252, extended by the security pass, 5 Dec 2026): changed by
// hand only on a calendar or book no layer keeps, and on a practice copy's rows. No read is needed to judge them.
const fieldsOf = (keys) => keys.map((key) => ({ id: `f_${key}`, key, type: "text", options: {}, obsolete: false }));
const CALENDARS = {
  id: "t_calendars",
  key: "calendars",
  obsolete: false,
  fields: fieldsOf(["name", "provider", "account", "external_id", "linked_by", "cursor", "page_cursor", "channel_id", "channel_resource", "colour"])
};
const BOOKS = {
  id: "t_books",
  key: "address_books",
  obsolete: false,
  fields: fieldsOf(["name", "provider", "account", "external_id", "linked_by", "cursor", "page_cursor"])
};
const locks = createLayerLocks({ apiFor: async () => assert.fail("nothing is read"), toRecord: (_table, row) => row });
const CALENDAR_WORDS = "This calendar is linked to Outlook Calendar: it's linked, unlinked and kept by the calendar layer (a Calendars part, or ask Planner), " +
  "so its account, its id there, who linked it and its events' links aren't changed by hand.";
const BOOK_WORDS = "This address book is linked to Outlook Contacts: it's linked, unlinked and kept by the contacts layer (an Address books part), " +
  "so its account, its id there, who linked it and its contacts' links aren't changed by hand.";
const OUTLOOK = { f_name: "Work", f_provider: "Outlook", f_account: "pat@example.com", f_external_id: "AAMk-work", f_linked_by: "7" };
const member = { options: {}, actor: { type: "person", id: "9", name: "Bo" } };

test("a member can't aim a linked Outlook calendar's reading at the linker's other calendars by its cursor, page position or channel", async () => {
  for (const values of [{ f_page_cursor: "/events" }, { f_cursor: "m11~/calendars/AAMk-private/calendarView/delta" }, { f_channel_id: "another-home-subscription" }, { f_channel_resource: "x" }]) {
    await assert.rejects(locks.check(member, [CALENDARS], CALENDARS, [{ id: "1", before: OUTLOOK, values }]), { statusCode: 409, code: "apps_layer_locked", message: CALENDAR_WORDS });
  }
});

test("a member can't aim a linked Outlook address book's reading at every contact of the linker by its cursor or page position", async () => {
  for (const values of [{ f_page_cursor: "/contacts" }, { f_cursor: "/contacts/delta" }]) {
    await assert.rejects(locks.check(member, [BOOKS], BOOKS, [{ id: "1", before: OUTLOOK, values }]), { statusCode: 409, code: "apps_layer_locked", message: BOOK_WORDS });
  }
});

test("a linked calendar's colour, an unlinked one's reading, a practice copy's and the layer's own change freely", async () => {
  await locks.check(member, [CALENDARS], CALENDARS, [{ id: "1", before: OUTLOOK, values: { f_colour: "#336699", f_name: "Work (Pat)" } }]);
  await locks.check(member, [CALENDARS], CALENDARS, [{ id: "1", before: { ...OUTLOOK, f_provider: "This app" }, values: { f_page_cursor: "" } }]);
  await locks.check({ ...member, practice: { id: "copy-1" } }, [CALENDARS], CALENDARS, [{ id: "1", before: OUTLOOK, values: { f_page_cursor: "/events" } }]);
  await locks.check({ ...member, layer: true }, [CALENDARS], CALENDARS, [{ id: "1", before: OUTLOOK, values: { f_cursor: "m11~delta", f_page_cursor: "" } }]);
});

test("a linked calendar's link is judged by its live fields, never by one removed before with the same name", async () => {
  const withOld = {
    ...CALENDARS,
    fields: [{ id: "f_old_provider", key: "provider", type: "text", options: {}, obsolete: true }, ...CALENDARS.fields]
  };
  const made = { f_name: "Boss", f_provider: "Google", f_account: "boss@example.com", f_external_id: "boss@group", f_linked_by: "1" };
  await assert.rejects(locks.created(member, [withOld], withOld, made), { statusCode: 409, code: "apps_layer_locked" });
  await assert.rejects(locks.check(member, [withOld], withOld, [{ id: "1", before: { f_name: "Ours", f_provider: "This app" }, values: made }]), {
    statusCode: 409, code: "apps_layer_locked"
  });
});
