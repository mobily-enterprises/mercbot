import assert from "node:assert/strict";
import test from "node:test";
import { connectedAccounts } from "../../packages/bots/src/server/connectedApps.js";

// An account a linked calendar or address book keeps by name (its title when it was linked: "Work · pat@example.com",
// or with its app's name, "Google Calendar: Work · pat@example.com") is found after it was renamed in Connect apps: its
// address, the title's last part, never changes, so the calendar keeps syncing and the picker still shows it linked.

const ACCOUNTS = [
  { id: "1", pluginId: "google-calendar", label: "pat@example.com", name: "Personal", status: "connected", userId: "3" },
  { id: "2", pluginId: "google-calendar", label: "sam@example.com", name: "Work", status: "connected", userId: "4" }
];
const find = (wanted) => connectedAccounts({ integrations: { reachableAccounts: async () => ACCOUNTS }, call: {} }, ["google-calendar"], "Google Calendar", wanted);

test("an account renamed since a calendar was linked is found by the name kept, by its address", async () => {
  assert.deepEqual((await find("Work · pat@example.com")).map((account) => account.id), ["1"]);
  assert.deepEqual((await find("Google Calendar: Work · pat@example.com")).map((account) => account.id), ["1"]);
  assert.deepEqual((await find("Personal · pat@example.com")).map((account) => account.id), ["1"], "its name now still finds it");
  await assert.rejects(find("Work · kim@example.com"), {
    message: "There's no connected Google Calendar account called Work · kim@example.com. Connected: Personal · pat@example.com; " +
      "Work · sam@example.com. Don't guess: ask which with ask_with_options (a card), listing these."
  }, "another address is no account of these");
});
