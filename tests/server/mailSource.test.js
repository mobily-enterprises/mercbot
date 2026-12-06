import assert from "node:assert/strict";
import test from "node:test";
import { mailSource, senderOf } from "../../packages/account/src/server/mailServers.js";

// A message as raw MIME, to append to a folder or send whole (mailServers.js mailSource), and whom an Email account's
// mail is from (senderOf): what a mail program reads in the headers and the parts.

/** A message's headers, by lower-case name, and its MIME parts' headers and bodies, as a mail program reads them. */
function readMessage(raw) {
  const text = String(raw);
  const headersOf = (block) => Object.fromEntries(block.split("\r\n").map((line) => {
    const colon = line.indexOf(":");
    return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()];
  }));
  const [head, ...rest] = text.split("\r\n\r\n");
  const headers = headersOf(head);
  const boundary = /boundary="([^"]+)"/u.exec(headers["content-type"])?.[1];
  const parts = boundary
    ? rest.join("\r\n\r\n").split(`--${boundary}`).slice(1, -1).map((part) => {
      const [partHead, ...body] = part.replace(/^\r\n/u, "").split("\r\n\r\n");
      return { headers: headersOf(partHead), body: body.join("\r\n\r\n").replace(/\r\n$/u, "") };
    })
    : [];
  return { headers, parts };
}

test("a message's files are attached by their names, of their own type or else application/octet-stream, whatever their names say", async () => {
  const { parts } = readMessage(await mailSource({
    from: "pat@example.com",
    to: ["ann@example.com"],
    subject: "Notes",
    text: "Two files.",
    attachments: [
      { name: "notes.txt", type: "text/plain", data: "hello" },
      { name: "photo.png", data: Buffer.from([1, 2, 3]) }
    ]
  }));
  assert.deepEqual(parts.slice(1).map((part) => ({
    type: part.headers["content-type"],
    disposition: part.headers["content-disposition"],
    data: Buffer.from(part.body, "base64").toString("hex")
  })), [
    { type: "text/plain; name=notes.txt", disposition: "attachment; filename=notes.txt", data: Buffer.from("hello").toString("hex") },
    { type: "application/octet-stream; name=photo.png", disposition: "attachment; filename=photo.png", data: "010203" }
  ]);
  assert.deepEqual([parts[0].headers["content-type"], parts[0].body], ["text/plain; charset=utf-8", "Two files."]);
});

test("a reply names the message it answers both as In-Reply-To and References; a new message names neither", async () => {
  const reply = readMessage(await mailSource({ from: "pat@example.com", to: ["ann@example.com"], subject: "Re: Notes", text: "Thanks", inReplyTo: "<q1@mail.example>" }));
  assert.deepEqual([reply.headers["in-reply-to"], reply.headers.references], ["<q1@mail.example>", "<q1@mail.example>"]);
  const fresh = readMessage(await mailSource({ from: "pat@example.com", to: ["ann@example.com"], subject: "Notes", text: "Hello" }));
  assert.deepEqual([fresh.headers["in-reply-to"], fresh.headers.references], [undefined, undefined]);
});

test("an account's mail is from its address beside the name given it, or from the address alone without one", async () => {
  assert.deepEqual(senderOf({ name: "Pat Smith", address: "pat@example.com" }), { name: "Pat Smith", address: "pat@example.com" });
  assert.equal(senderOf({ name: "", address: "pat@example.com" }), "pat@example.com");
  const from = async (settings) => readMessage(await mailSource({ from: senderOf(settings), to: ["ann@example.com"], text: "Hi" })).headers.from;
  assert.equal(await from({ name: "Pat Smith", address: "pat@example.com" }), "Pat Smith <pat@example.com>");
  assert.equal(await from({ address: "pat@example.com" }), "pat@example.com");
});
