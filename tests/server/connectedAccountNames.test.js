import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { connectedAccounts, tellApart } from "../../packages/bots/src/server/connectedApps.js";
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
      "Work · sam@example.com. Don't guess: ask which with ask_with_options (a card), listing these in words, by whose each is and " +
      "its app, with an address only where two would otherwise read the same."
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
  const { mailboxes, howToAnswer } = await tools.searchEmail.execute({ query: "is:unread" }, {});
  assert.deepEqual(mailboxes.map(({ account, mine, connectedBy }) => ({ account, mine, connectedBy })), [
    { account: "Gmail: pat@example.org", mine: true, connectedBy: undefined },
    { account: "Gmail: office@example.org", mine: false, connectedBy: "Tony" }
  ]);
  // The owner, 20 Dec 2026: mailboxes are named in words, never by their address, so fewer addresses reach the screen.
  assert.equal(howToAnswer, "Start with one line naming each account you checked. Name each account in words, by whose it is and its app (your Google calendar, which the home shares; Ana's Outlook calendar; the home's Gmail Sam connected), never by its address: show an address only when the person asks for it, or when two accounts would otherwise read the same, and then only as much of it as tells them apart. Addresses are for the tools' account field, not for your answer. Then answer in one section per account, " +
    "headed with its name. Say you changed nothing in any of them. Then check each label against what you saw: whose mail it is and " +
    "what kind (work or personal). If a label doesn't fit, for example work on a personal mailbox, or one that seems to be someone " +
    "else's, say so beside that account and make your last line the question whether to check only one of them from now on, " +
    "instead of any other follow-up.");
});

// The owner, 20 Dec 2026: an account is named in words, by whose it is and its app, and shows what tells it apart only
// when the same person connected another of that app: its label, else the shortest part of its address that differs.
test("what tells an account apart is nothing when it's the only one of its app its person connected, else the shortest part that differs", async () => {
  const rows = [
    { id: "1", pluginId: "gmail", name: "", label: "office@example.org", status: "connected", userId: "8" },
    { id: "2", pluginId: "gmail", name: "", label: "ana@example.org", status: "connected", userId: "8" },
    { id: "3", pluginId: "gmail", name: "Home", label: "ana@home.example", status: "connected", userId: "8" },
    { id: "4", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" },
    { id: "5", pluginId: "google-calendar", name: "", label: "office@example.org", status: "connected", userId: "7" },
    { id: "6", pluginId: "outlook", name: "", label: "ana@work.example", status: "connected", userId: "9" },
    { id: "7", pluginId: "outlook", name: "", label: "ana@home.example", status: "connected", userId: "9" }
  ];
  const access = { integrations: { reachableAccounts: async () => rows }, call: {} };
  const apart = (id) => {
    const row = rows.find((entry) => entry.id === id);
    return tellApart(access, { id, pluginId: row.pluginId, userId: row.userId, address: row.label });
  };
  assert.deepEqual(await Promise.all(["1", "2", "3", "4", "5", "6"].map(apart)), ["office", "ana@example.org", "Home", "", "", "@work.example"]);
  assert.equal(await tellApart({ ...access, script: true }, { id: "1", pluginId: "gmail", userId: "8", address: "office@example.org" }), "",
    "an app's script names no account to anyone");
});
