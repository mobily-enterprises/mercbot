import assert from "node:assert/strict";
import test from "node:test";
import { createScriptLayers } from "../../packages/apps/src/server/scriptLayers.js";

// A script's calls of the home's layers (D-246, D-249, D-254) say what they take when given something else: a calendar or
// address book is linked from a provider the layer knows, named by its account and id as available() gives them, and
// layers.refresh takes calendars or address books. Each is refused in words before anything is read, asked or nudged;
// the run's connected apps, records and schedule are stand-ins that fail if they are.
function run() {
  const connectedApps = { forRun: () => async () => assert.fail("no connected account is called") };
  const schedule = { forHome: () => ({}), address: () => "", nudge: async () => assert.fail("nothing is nudged") };
  return createScriptLayers({ connectedApps, webhooks: { seal: () => "seal" }, schedule, homeZone: { zoneOf: async () => "UTC" } }).forRun({
    ctx: { options: { context: { workspace: { id: "5" } } } },
    limits: { data: 50 },
    row: { kind: "action" },
    hostWith: () => async () => assert.fail("no record is read"),
    personOfRun: async () => assert.fail("no one is looked up")
  });
}

test("a script links a calendar only from a provider the calendar layer knows, by its account and id", async () => {
  await assert.rejects(run()("calendars", "link", [{ provider: "This app", account: "pat@example.com", id: "x" }]), {
    message: "a calendar is linked from Google or Outlook or CalDAV or Calendar feed"
  });
  await assert.rejects(run()("calendars", "link", [{ provider: "Google", id: "family@group" }]), {
    message: "a calendar to link names its account and its id, as calendars.available() gives them"
  });
});

test("a script links an address book only from a provider the contacts layer knows, by its account and id", async () => {
  await assert.rejects(run()("addressBooks", "link", [{ provider: "Paper", account: "pat@example.com", id: "x" }]), {
    message: "an address book is linked from Google or Outlook or CardDAV"
  });
  await assert.rejects(run()("addressBooks", "link", [{ provider: "Google", account: "pat@example.com" }]), {
    message: "an address book to link names its account and its id, as addressBooks.available() gives them"
  });
});

test("layers.refresh takes calendars or address books, and says so of anything else", async () => {
  await assert.rejects(run()("layers", "refresh", ["mail"]), { message: 'layers.refresh takes "calendars" or "addressBooks", and maybe one\'s id' });
});
