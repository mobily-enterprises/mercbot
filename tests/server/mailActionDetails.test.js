import assert from "node:assert/strict";
import test from "node:test";
import * as imap from "../../packages/bots/src/server/imapApps.js";
import { MAIL, MAIL_ACTIONS } from "../../packages/bots/src/server/mailTools.js";
import { accessOf } from "../support/appKey.mjs";
import { fakeMailbox } from "../support/fakeImap.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// The event lines an approved mail change leaves (mailTools.js, D-42): a label made, renamed or deleted, and what each
// kind of mailbox keeps of a deleted one's mail; and a forward that couldn't carry the email's attachments says so.
// Gmail and Graph are stand-ins answering their APIs; an Email account is a fake IMAP server.

const LIVE = Object.freeze({ APP_ENV: "production" });

/** Gmail's and Graph's stand-in: each request answered by the first "METHOD part" route it matches, kept with body. */
const fakeApi = (context, routes) => routeFetch(context, routes, { record: ({ method, url, body }) => `${method} ${url}${body ? ` ${body}` : ""}` });

/** An approved action's context for Pat (person 5), with their own account of `pluginId` connected, whose key `token` is. */
const patsAccount = (pluginId, token = "token") => ({
  integrations: {
    reachableAccounts: async () => [{ id: "1", pluginId, name: "", label: "pat@example.com", status: "connected", userId: "5" }],
    connections: { accessToken: async () => accessOf(token) }
  },
  call: { context: { actor: { id: "5" } } },
  env: LIVE
});

const GMAIL_LABELS = Object.freeze({ labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_9", name: "Trips", type: "user" }] });
const OUTLOOK_FOLDERS = Object.freeze({ value: [{ id: "f9", displayName: "Trips", childFolderCount: 0 }] });

test("making a mail label leaves an event line naming it and the mailbox", async (context) => {
  const calls = fakeApi(context, { "POST /labels": [200, { id: "Label_9", name: "Trips" }] });
  const done = await MAIL_ACTIONS["mail_labels.create"].run(patsAccount("gmail"), { name: "Trips" });
  assert.deepEqual(done, { kind: "event", role: "system", body: { text: "Made the label Trips", detail: "Made the label Trips in Gmail: pat@example.com." }, result: {} });
  assert.deepEqual(calls, ['POST https://gmail.googleapis.com/gmail/v1/users/me/labels {"name":"Trips","labelListVisibility":"labelShow","messageListVisibility":"show"}']);
});

test("renaming a mail label leaves an event line with its old and new names", async (context) => {
  const calls = fakeApi(context, {
    "GET /mailFolders?": [200, OUTLOOK_FOLDERS],
    "PATCH /mailFolders/f9": [200, { id: "f9", displayName: "Holidays" }]
  });
  const done = await MAIL_ACTIONS["mail_labels.rename"].run(patsAccount("outlook"), { name: "Trips", newName: "Holidays" });
  assert.deepEqual(done.body, { text: "Renamed the label Trips to Holidays", detail: "Renamed the label Trips to Holidays in Outlook: pat@example.com." });
  assert.equal(calls.at(-1), 'PATCH https://graph.microsoft.com/v1.0/me/mailFolders/f9 {"displayName":"Holidays"}');
});

test("deleting a Gmail label says its emails keep everything but the label", async (context) => {
  const calls = fakeApi(context, { "GET /labels": [200, GMAIL_LABELS], "DELETE /labels/Label_9": [204, null] });
  const done = await MAIL_ACTIONS["mail_labels.delete"].run(patsAccount("gmail"), { name: "Trips" });
  assert.deepEqual(done.body, {
    text: "Deleted the label Trips",
    detail: "Deleted the label Trips in Gmail: pat@example.com. Its emails keep everything but the label."
  });
  assert.equal(calls.at(-1), "DELETE https://gmail.googleapis.com/gmail/v1/users/me/labels/Label_9");
});

test("deleting an Outlook folder says it went to Deleted Items with its mail", async (context) => {
  const calls = fakeApi(context, { "GET /mailFolders?": [200, OUTLOOK_FOLDERS], "DELETE /mailFolders/f9": [204, null] });
  const done = await MAIL_ACTIONS["mail_labels.delete"].run(patsAccount("outlook"), { name: "Trips" });
  assert.deepEqual(done.body, {
    text: "Deleted the label Trips",
    detail: "Deleted the label Trips in Outlook: pat@example.com. The folder and its mail went to Deleted Items."
  });
  assert.equal(calls.at(-1), "DELETE https://graph.microsoft.com/v1.0/me/mailFolders/f9");
});

test("deleting an Email account's folder says it was empty, so no email went with it", async (context) => {
  const mailbox = fakeMailbox({ folders: [{ path: "INBOX", specialUse: "\\Inbox" }, { path: "Trips" }] });
  // An account's key reaches the actions as its token alone, so the IMAP provider is given the fake server's libraries.
  const connecting = { Client: mailbox.Client, createTransport: mailbox.createTransport, resolve: mailbox.resolve };
  const original = MAIL.email;
  MAIL.email = { ...imap, deleteLabel: (key, name) => imap.deleteLabel({ ...key, connecting }, name) };
  context.after(() => { MAIL.email = original; });
  const settings = { address: "pat@example.com", username: "pat@example.com", password: "app-password", imap: { host: "mail.example.com", port: 993 }, smtp: { host: "smtp.example.com", port: 465 } };
  const done = await MAIL_ACTIONS["mail_labels.delete"].run(patsAccount("email", JSON.stringify(settings)), { name: "Trips" });
  assert.deepEqual(done.body, {
    text: "Deleted the label Trips",
    detail: "Deleted the label Trips in Email: pat@example.com. It was empty, so no email went with it."
  });
  assert.equal(mailbox.commands.includes("mailboxDelete"), true);
});

test("a forward that couldn't carry the email's attachments tells the bot they weren't included", async (context) => {
  const message = { threadId: "t9", payload: { mimeType: "text/plain", headers: [{ name: "From", value: "Ana <ana@example.com>" }, { name: "Subject", value: "Tickets" }], body: { data: "" } } };
  fakeApi(context, { "GET /messages/m9": [200, message], "POST /messages/send": [200, { id: "s1" }] });
  const done = await MAIL_ACTIONS.forward_email.run(patsAccount("gmail"), { id: "m9", to: ["sam@example.com"] });
  assert.deepEqual(done.body, {
    text: "Forwarded: Fwd: Tickets",
    detail: "Forwarded \"Fwd: Tickets\" from Gmail: pat@example.com to sam@example.com. Its attachments weren't included."
  });
});

test("a forward that kept the email's attachments says nothing of them", async (context) => {
  fakeApi(context, { "GET /messages/m2": [200, { subject: "Tickets" }], "POST /messages/m2/forward": [202, {}] });
  const done = await MAIL_ACTIONS.forward_email.run(patsAccount("outlook"), { id: "m2", to: ["sam@example.com"] });
  assert.deepEqual(done.body, { text: "Forwarded: FW: Tickets", detail: "Forwarded \"FW: Tickets\" from Outlook: pat@example.com to sam@example.com." });
});
