import assert from "node:assert/strict";
import test from "node:test";
import { createLayerLocks } from "../../packages/apps/src/server/layerLocks.js";

// What links a calendar is the layer's (D-252, extended 5 Dec 2026), but a practice copy's rows (an app's tests, a
// draft's preview) are play data no layer reads: there a linked calendar's account changes, and a linked one is made,
// as any row is. What links a calendar needs no read to judge, so the home's records are never asked for.
const CALENDARS = {
  id: "t_calendars",
  key: "calendars",
  obsolete: false,
  fields: ["name", "provider", "account", "external_id", "linked_by"].map((key) => ({ id: `f_${key}`, key, type: "text", options: {}, obsolete: false }))
};
const locks = createLayerLocks({ apiFor: async () => assert.fail("nothing is read"), toRecord: (_table, row) => row });
const WORDS = "This calendar is linked to Google Calendar: it's linked, unlinked and kept by the calendar layer (a Calendars part, or ask Planner), " +
  "so its account, its id there, who linked it and its events' links aren't changed by hand.";
const LINKED = { f_name: "Family", f_provider: "Google", f_account: "pat@example.com", f_external_id: "family@group", f_linked_by: "7" };

test("a practice copy's linked calendar takes a new account by hand, which the home's own refuses", async () => {
  const change = [{ id: "1", before: LINKED, values: { f_account: "boss@example.com" } }];
  await assert.rejects(locks.check({ options: {} }, [CALENDARS], CALENDARS, change), { statusCode: 409, code: "apps_layer_locked", message: WORDS });
  await locks.check({ options: {}, practice: { id: "copy-1" } }, [CALENDARS], CALENDARS, change);
});

test("a practice copy's calendar is made linked by hand, which the home's own refuses", async () => {
  await assert.rejects(locks.created({ options: {} }, [CALENDARS], CALENDARS, LINKED), { statusCode: 409, code: "apps_layer_locked", message: WORDS });
  await locks.created({ options: {}, practice: { id: "copy-1" } }, [CALENDARS], CALENDARS, LINKED);
});
