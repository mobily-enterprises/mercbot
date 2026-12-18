import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { connectedAccounts } from "../../packages/bots/src/server/connectedApps.js";
import { accessOf } from "../support/appKey.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// An account a linked calendar or address book keeps by name (its title when it was linked: "Work · pat@example.com",
// or with its app's name, "Google Calendar: Work · pat@example.com") is found after it was renamed in Connect apps: its
// address, the title's last part, never changes, so the calendar keeps syncing and the picker still shows it linked.
// And the mail tools say whose each mailbox is: the person's own, or the home's, connected by someone they name.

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

// The person, 18 Dec: a bot called a mailbox someone else connected "your mailbox". A turn of Pat's (person 7) in a
// home with Pat's Gmail and the one Tony (person 8) connected, Gmail's search answering no mail.
test("search_email says the person's own mailbox is theirs, and names who connected one someone else did", async (context) => {
  const accounts = [
    { id: "1", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" },
    { id: "2", pluginId: "gmail", name: "", label: "office@example.org", status: "connected", userId: "8" }
  ];
  const integrations = {
    reachableAccounts: async () => accounts,
    namesOf: async (userIds) => new Map(userIds.filter((id) => id === "8").map((id) => [id, "Tony"])),
    connections: { accessToken: async (id) => accessOf(`key-${id}`) }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  const { tools } = buildTools(turnDoubles({ approvals: {}, computer: {}, seat, integrations, call: { context: { actor: { id: "7" } } } }));
  routeFetch(context, { "GET https://gmail.googleapis.com/gmail/v1/users/me/messages?": [200, {}] });
  const { mailboxes } = await tools.searchEmail.execute({ query: "is:unread" }, {});
  assert.deepEqual(mailboxes.map(({ account, mine, connectedBy }) => ({ account, mine, connectedBy })), [
    { account: "Gmail: pat@example.org", mine: true, connectedBy: undefined },
    { account: "Gmail: office@example.org", mine: false, connectedBy: "Tony" }
  ]);
});
