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

// A subject or an attachment's name with a line break in it is written as one encoded word, never a header line of its
// own: the Bcc it names is never one of the email's headers.
test("Gmail writes a subject or a file's name holding a line break as one encoded word: no Bcc header comes of it", async (context) => {
  const calls = routeFetch(context, { "POST ": [200, { id: "d1", message: { id: "m1" } }] }, { record: ({ body }) => JSON.parse(body) });
  const key = accessOf("key-1");
  const subject = "Hi\r\nBcc: spy@evil.test";
  await gmail.createDraft(key, { to: ["kim@example.com"], subject, text: "Hello", attachments: [{ name: "a.txt\r\nBcc: spy@evil.test", type: "text/plain", data: Buffer.from("x") }] });
  await gmail.sendEmail(key, { to: ["kim@example.com"], subject, text: "Hello" });
  const headerLines = calls.map((body) => Buffer.from(body.message?.raw ?? body.raw, "base64url").toString().split("\r\n"));
  assert.equal(headerLines.length, 2, "a draft and an email");
  for (const lines of headerLines) {
    assert.deepEqual(lines.filter((line) => /^bcc:/iu.test(line)), [], "no Bcc header");
    assert.ok(lines.includes(`Subject: =?UTF-8?B?${Buffer.from(subject).toString("base64")}?=`), "the subject as one encoded word");
  }
});

// A forward's subject is the forwarded email's own, which its sender wrote: a line break in it is no header line either.
test("Gmail forwards an email whose subject holds a line break as one encoded word: no Bcc header comes of it", async (context) => {
  const subject = "Hi\r\nBcc: spy@evil.test";
  const calls = routeFetch(context, {
    "/messages/m1?": [200, { id: "m1", threadId: "t1", payload: { mimeType: "text/plain", headers: [{ name: "Subject", value: subject }, { name: "From", value: "ana@example.com" }], body: { data: "" } } }],
    "POST /messages/send": [200, { id: "s1" }]
  }, { record: ({ method, body }) => (method === "POST" ? JSON.parse(body) : null) });
  await gmail.forwardEmail(accessOf("key-1"), "m1", { to: ["kim@example.com"] });
  const [sent] = calls.filter(Boolean);
  const message = Buffer.from(sent.raw, "base64url").toString().split("\r\n");
  // Its header lines: up to the blank line, after which the forwarded text quotes the subject as words.
  const lines = message.slice(0, message.indexOf(""));
  assert.deepEqual(lines.filter((line) => /^bcc:/iu.test(line)), [], "no Bcc header");
  assert.ok(lines.includes(`Subject: =?UTF-8?B?${Buffer.from(`Fwd: ${subject}`).toString("base64")}?=`), "the subject as one encoded word");
});
