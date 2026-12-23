import assert from "node:assert/strict";
import test from "node:test";
import * as gmail from "../../packages/bots/src/server/googleApps.js";
import * as email from "../../packages/bots/src/server/imapApps.js";
import { accessOf } from "../support/appKey.mjs";
import { fakeMailbox } from "../support/fakeImap.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// The values that become an email's header lines (recipients, the message a reply answers) never carry a line break:
// one would end its header and start another, such as a Bcc the person's approval never named (2026-12-06). Gmail's raw
// message and an Email account's are built here; Outlook's are Graph's JSON, which builds its own headers.

const INJECTED = "kim@example.com\r\nBcc: spy@evil.test";

test("Gmail refuses a line break in a draft's or an email's recipients or the message it answers, before anything is sent", async (context) => {
  const calls = routeFetch(context, {}, { record: ({ method, url }) => `${method} ${url}` });
  const key = accessOf("key-1");
  await assert.rejects(gmail.createDraft(key, { to: [INJECTED], subject: "Hi", text: "Hello" }), { message: "An email's to can't have a line break in it." });
  await assert.rejects(gmail.createDraft(key, { to: ["kim@example.com"], cc: [INJECTED], subject: "Hi", text: "Hello" }), { message: "An email's cc can't have a line break in it." });
  await assert.rejects(gmail.sendEmail(key, { to: ["kim@example.com"], subject: "Re: Hi", text: "Yes", inReplyTo: { messageId: "<a@b>\r\nBcc: spy@evil.test" } }), {
    message: "An email's inReplyTo can't have a line break in it."
  });
  assert.deepEqual(calls, [], "Gmail was never asked");
});

test("an Email account refuses a line break in a draft's or an email's recipients or the message it answers, before anything is saved or sent", async () => {
  const mailbox = fakeMailbox({ folders: [{ path: "Drafts", specialUse: "\\Drafts" }, { path: "Sent", specialUse: "\\Sent" }] });
  const settings = { address: "pat@shop.example", username: "pat@shop.example", password: "app-password", imap: { host: "mail.shop.example", port: 993 }, smtp: { host: "smtp.shop.example", port: 465 } };
  const key = { token: JSON.stringify(settings), connecting: { Client: mailbox.Client, createTransport: mailbox.createTransport, resolve: mailbox.resolve } };
  await assert.rejects(email.createDraft(key, { to: [INJECTED], subject: "Hi", text: "Hello" }), { message: "An email's to can't have a line break in it." });
  await assert.rejects(email.sendEmail(key, { to: ["kim@example.com"], cc: [INJECTED], subject: "Hi", text: "Hello" }), { message: "An email's cc can't have a line break in it." });
  await assert.rejects(email.sendEmail(key, { to: ["kim@example.com"], subject: "Re: Hi", text: "Yes", inReplyTo: { messageId: "<a@b>\r\nBcc: spy@evil.test" } }), {
    message: "An email's inReplyTo can't have a line break in it."
  });
  assert.deepEqual(mailbox.folder("Drafts").messages, [], "no draft was saved");
  assert.deepEqual(mailbox.sent, [], "nothing was sent");
});
