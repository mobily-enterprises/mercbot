import assert from "node:assert/strict";
import test from "node:test";
import * as google from "../../packages/bots/src/server/googleApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { MAIL_ACTIONS, buildMailTools } from "../../packages/bots/src/server/mailTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";
import { withGmailBatches } from "../support/gmailBatch.mjs";

// The account's key as integrations hands it over (D-96): its token, and its own paced fetch to the stand-in app.
const KEY = appKey("k");

// The rest of the mailbox (D-42), against stand-ins for Gmail's and Graph's APIs. Each call is kept, a batched one
// (Gmail's batch, Graph's $batch) as the call it carries; `calls.sent` counts the requests that reached the network.
function fakeApi(context, routes) {
  const calls = [];
  calls.sent = 0;
  const original = globalThis.fetch;
  const one = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET", body: options.body ? JSON.parse(options.body) : null });
    const match = Object.entries(routes).find(([pattern]) => {
      const [method, part] = pattern.includes(" ") ? pattern.split(" ") : ["", pattern];
      return (!method || method === (options.method || "GET")) && String(url).includes(part);
    });
    const [status, body] = match ? match[1] : [404, { error: { message: "not found" } }];
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  };
  const standIn = withGmailBatches(async (url, options = {}) => {
    if (!String(url).endsWith("/v1.0/$batch")) return one(url, options);
    const responses = [];
    for (const request of JSON.parse(options.body).requests) {
      const answer = await one(`https://graph.microsoft.com/v1.0${request.url}`, { method: request.method, body: request.body ? JSON.stringify(request.body) : undefined });
      responses.push({ id: request.id, status: answer.status, body: answer.status === 204 ? {} : await answer.json() });
    }
    return new Response(JSON.stringify({ responses }), { status: 200 });
  });
  globalThis.fetch = (url, options) => {
    calls.sent += 1;
    return standIn(url, options);
  };
  context.after(() => { globalThis.fetch = original; });
  return calls;
}
const decoded = (raw) => Buffer.from(raw, "base64url").toString("utf8");

test("Gmail: sorting mail uses labels and the bin, and undo reverses each", async (context) => {
  const calls = fakeApi(context, {
    "/labels": [200, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_7", name: "Receipts", type: "user" }] }],
    "/batchModify": [204, null],
    "/trash": [200, {}],
    "/untrash": [200, {}]
  });
  await google.organiseEmail(KEY, "m1", { action: "archive" });
  await google.organiseEmail(KEY, "m1", { action: "spam", undo: true });
  await google.organiseEmail(KEY, "m1", { action: "bin" });
  await google.organiseEmail(KEY, "m1", { action: "bin", undo: true });
  await google.organiseEmail(KEY, "m1", { action: "move", label: "receipts" });
  const changes = calls.filter((call) => call.method === "POST").map((call) => `${call.url.split("/messages/")[1]} ${JSON.stringify(call.body)}`);
  assert.deepEqual(changes, [
    'batchModify {"ids":["m1"],"addLabelIds":[],"removeLabelIds":["INBOX"]}',
    'batchModify {"ids":["m1"],"addLabelIds":["INBOX"],"removeLabelIds":["SPAM"]}',
    "m1/trash null",
    "m1/untrash null",
    'batchModify {"ids":["m1"],"addLabelIds":["Label_7"],"removeLabelIds":["INBOX"]}'
  ]);
  await assert.rejects(google.organiseEmail(KEY, "m1", { action: "label", label: "Nope" }), /no label called Nope/u);
});

test("Gmail: sorting several emails is one change for them all, the bin one batch of them", async (context) => {
  const calls = fakeApi(context, {
    "/labels": [200, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_7", name: "Receipts", type: "user" }] }],
    "/batchModify": [204, null],
    "/trash": [200, {}]
  });
  const turn = {
    integrations: {
      reachableAccounts: async () => [{ id: "1", pluginId: "gmail", status: "connected", label: "pat@example.com", userId: "5" }],
      connections: { accessToken: async () => accessOf("token") }
    },
    call: {}
  };
  const ids = Array.from({ length: 30 }, (_, index) => `m${index}`);
  const moved = await MAIL_ACTIONS["organise_email.move"].run(turn, { action: "move", ids, label: "Receipts" });
  assert.deepEqual([moved.body.text, moved.result], ["Moved to Receipts: 30 emails", { ids }]);
  const posts = () => calls.filter((call) => call.method === "POST").map((call) => [call.url.replace(/^.*\/gmail\/v1\/users\/me/u, ""), call.body]);
  assert.deepEqual(posts(), [["/messages/batchModify", { ids, addLabelIds: ["Label_7"], removeLabelIds: ["INBOX"] }]], "one request for 30 emails");
  calls.length = 0;
  await MAIL_ACTIONS["organise_email.archive"].run(turn, { action: "archive", ids: ["m1", "m2"], undo: true });
  assert.deepEqual(posts(), [["/messages/batchModify", { ids: ["m1", "m2"], addLabelIds: ["INBOX"], removeLabelIds: [] }]]);
  calls.length = 0;
  const before = calls.sent;
  await MAIL_ACTIONS["organise_email.bin"].run(turn, { action: "bin", ids: ["m1", "m2"] });
  assert.deepEqual([posts().map(([url]) => url), calls.sent - before], [["/messages/m1/trash", "/messages/m2/trash"], 1], "Gmail bins them in one batch request");
});

// Sorting many emails is a request for every batch, never one for each: Gmail's bin one batch (50 a request), Outlook's
// moves and flags one $batch for every 20, its labels two (their categories read, then changed).
test("sorting 40 emails asks Gmail and Outlook a request for each batch, never one for each email", async (context) => {
  const calls = fakeApi(context, {
    "/trash": [200, {}],
    "/move": [201, { id: "moved" }],
    "GET /messages/": [200, { categories: ["Red"] }],
    "PATCH /messages/": [200, {}]
  });
  const asked = async (count) => {
    const ids = Array.from({ length: count }, (_, index) => `m${index}`);
    const counts = [];
    for (const [app, args] of [[google, { action: "bin" }], [microsoft, { action: "spam" }], [microsoft, { action: "label", label: "Receipts" }], [microsoft, { action: "mark_read" }]]) {
      const before = calls.sent;
      const done = await app.organiseEmails(KEY, ids, args);
      counts.push([done.ids.length, done.ids.at(-1), calls.sent - before]);
    }
    return counts;
  };
  assert.deepEqual(await asked(2), [[2, "m1", 1], [2, "moved", 1], [2, "m1", 2], [2, "m1", 1]]);
  assert.deepEqual(await asked(40), [[40, "m39", 1], [40, "moved", 2], [40, "m39", 4], [40, "m39", 2]]);
  const labelled = calls.filter((call) => call.method === "PATCH" && call.body.categories).at(-1);
  assert.deepEqual([labelled.url, labelled.body], ["https://graph.microsoft.com/v1.0/me/messages/m39", { categories: ["Red", "Receipts"] }]);
});

test("Gmail: a saved draft changed in one field keeps the rest as it was", async (context) => {
  const draftBody = Buffer.from("Hi Kim,\nSee you Friday.").toString("base64url");
  const calls = fakeApi(context, {
    "GET /drafts/d1": [200, { id: "d1", message: { payload: { mimeType: "text/plain", headers: [{ name: "To", value: "kim@example.com" }, { name: "Subject", value: "Friday" }], body: { data: draftBody } } } }],
    "PUT /drafts/d1": [200, { id: "d1" }],
    "POST /drafts": [200, { id: "d2" }]
  });
  await google.updateDraft(KEY, "d1", { subject: "Friday dinner" });
  const update = calls.find((call) => call.method === "PUT");
  assert.equal(decoded(update.body.message.raw), "To: kim@example.com\r\nSubject: Friday dinner\r\nMIME-Version: 1.0\r\n" +
    `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("Hi Kim,\nSee you Friday.").toString("base64")}`);
  assert.deepEqual(await google.createDraft(KEY, { to: ["sam@example.com"], subject: "Hello", text: "Hi Sam" }), { id: "d2" });
});

test("Gmail: a forward carries the original below the note, its attachments said to be left out", async (context) => {
  const calls = fakeApi(context, {
    "GET /messages/m9": [200, { threadId: "t9", payload: { mimeType: "text/plain", headers: [{ name: "From", value: "Ana <ana@example.com>" }, { name: "Subject", value: "Tickets" }, { name: "To", value: "pat@example.com" }], body: { data: Buffer.from("Two tickets attached.").toString("base64url") } } }],
    "/messages/send": [200, { id: "s1" }]
  });
  const sent = await google.forwardEmail(KEY, "m9", { to: ["sam@example.com"], note: "FYI" });
  assert.deepEqual([sent.subject, sent.attachmentsLeftOut], ["Fwd: Tickets", true]);
  const forward = decoded(calls.find((call) => call.url.endsWith("/messages/send")).body.raw);
  assert.equal(Buffer.from(forward.split("\r\n\r\n")[1], "base64").toString(),
    "FYI\n\n---------- Forwarded message ----------\nFrom: Ana <ana@example.com>\nDate: \nSubject: Tickets\nTo: pat@example.com\n\nTwo tickets attached.");
});

test("Outlook: sorting moves to Outlook's own folders and labels are categories", async (context) => {
  const calls = fakeApi(context, {
    "/move": [200, { id: "m1-moved" }],
    "GET /messages/m1?$select=categories": [200, { categories: ["Red"] }],
    "PATCH /messages/m1": [200, {}]
  });
  assert.deepEqual(await microsoft.organiseEmail(KEY, "m1", { action: "spam" }), { id: "m1-moved" });
  await microsoft.organiseEmail(KEY, "m1", { action: "bin", undo: true });
  await microsoft.organiseEmail(KEY, "m1", { action: "label", label: "Receipts" });
  await microsoft.organiseEmail(KEY, "m1", { action: "star" });
  assert.deepEqual(calls.filter((call) => call.method !== "GET").map((call) => JSON.stringify(call.body)), [
    '{"destinationId":"junkemail"}',
    '{"destinationId":"inbox"}',
    '{"categories":["Red","Receipts"]}',
    '{"flag":{"flagStatus":"flagged"}}'
  ]);
});

test("Outlook: a forward is Outlook's own, with the note as its comment; mail filters are Gmail's only", async (context) => {
  const calls = fakeApi(context, {
    "GET /messages/m2?$select=subject": [200, { subject: "Tickets" }],
    "/forward": [202, {}]
  });
  const sent = await microsoft.forwardEmail(KEY, "m2", { to: ["sam@example.com"], note: "FYI" });
  assert.equal(sent.subject, "FW: Tickets");
  assert.deepEqual(calls.at(-1).body, { comment: "FYI", toRecipients: [{ emailAddress: { address: "sam@example.com" } }] });
  await assert.rejects(microsoft.mailFilters(KEY), /this is for Gmail/u);
});

test("Outlook: Gmail's in: words search Outlook's own folders, or one of the person's by name", async (context) => {
  const calls = fakeApi(context, {
    "/mailFolders/junkemail/messages": [200, { value: [{ id: "j1", subject: "Win", from: { emailAddress: { address: "x@example.com" } }, receivedDateTime: new Date().toISOString(), isRead: false }] }],
    "GET /mailFolders?$top": [200, { value: [{ id: "F42", displayName: "Receipts" }] }],
    "/mailFolders/F42/messages": [200, { value: [] }]
  });
  assert.equal((await microsoft.searchEmail(KEY, "in:spam"))[0].id, "j1");
  await microsoft.searchEmail(KEY, "in:receipts from:shop");
  assert.match(decodeURIComponent(calls.at(-1).url), /\/mailFolders\/F42\/messages\?\$search="from:shop"/u);
});

test("Outlook: folders past Graph's first page and folders inside folders are listed and found by name", async (context) => {
  const GRAPH = "https://graph.microsoft.com/v1.0/me";
  const pages = {
    [`${GRAPH}/mailFolders?`]: {
      value: [{ id: "IN", displayName: "Inbox", childFolderCount: 0 }, { id: "P", displayName: "Projects", childFolderCount: 1 }],
      "@odata.nextLink": `${GRAPH}/mailFolders?$skip=100`
    },
    [`${GRAPH}/mailFolders?$skip=100`]: { value: [{ id: "R", displayName: "Receipts", childFolderCount: 0 }] },
    [`${GRAPH}/mailFolders/P/childFolders?`]: { value: [{ id: "P26", displayName: "2026", childFolderCount: 0 }] }
  };
  const moved = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    if (options.method === "POST") {
      moved.push(JSON.parse(options.body).destinationId);
      return new Response(JSON.stringify({ id: "m-moved" }), { status: 200 });
    }
    const page = Object.entries(pages).find(([start]) => String(url) === start || (start.endsWith("?") && String(url).startsWith(start) && !String(url).includes("$skip")));
    return new Response(JSON.stringify(page ? page[1] : { error: { message: "not found" } }), { status: page ? 200 : 404 });
  };
  context.after(() => { globalThis.fetch = original; });

  assert.deepEqual((await microsoft.mailLabels(KEY)).map((folder) => [folder.id, folder.name]), [
    ["IN", "Inbox"],
    ["P", "Projects"],
    ["R", "Receipts"],
    ["P26", "Projects/2026"]
  ]);
  await microsoft.organiseEmail(KEY, "m1", { action: "move", label: "Receipts" });
  await microsoft.organiseEmail(KEY, "m1", { action: "move", label: "Projects/2026" });
  await microsoft.organiseEmail(KEY, "m1", { action: "move", label: "2026" });
  assert.deepEqual(moved, ["R", "P26", "P26"]);
});

test("each mail action is its own switch: one switched off everywhere leaves the tool, all off removes it", () => {
  const shared = { appFor: () => ({}), attempt: async () => ({}), failed: (error) => ({ error: error.message }), account: () => undefined, statusLine: undefined, personAsked: undefined };
  const all = buildMailTools({ ...shared, removed: [] });
  assert.deepEqual(Object.keys(all).sort(), ["forwardEmail", "mailAccount", "mailDrafts", "mailLabels", "organiseEmail"]);
  assert.deepEqual(all.mailDrafts.inputSchema.shape.action.options, ["list", "read", "create", "update", "delete", "send"]);

  const fewer = buildMailTools({ ...shared, removed: ["mail_drafts.send", "mail_drafts.delete", "mail_labels.create", "mail_labels.rename", "mail_labels.delete"] });
  assert.deepEqual(fewer.mailDrafts.inputSchema.shape.action.options, ["list", "read", "create", "update"]);
  assert.equal(fewer.mailLabels, undefined, "every label action off: no label tool");
});

// Every change goes through approvals; sending and deleting only go ahead unasked when the person asked for exactly that.
test("a card asking to sort mail says what it would do to which emails, in the label's own words", () => {
  const ask = (action, args) => MAIL_ACTIONS[`organise_email.${action}`].question({ action, ...args });
  assert.deepEqual([
    ask("archive", { ids: ["m1", "m2", "m3"] }),
    ask("archive", { ids: ["m1"], undo: true }),
    ask("bin", { ids: ["m1"] }),
    ask("bin", { ids: ["m1", "m2"], undo: true }),
    ask("spam", { ids: ["m1", "m2"] }),
    ask("mark_read", { ids: ["m1", "m2"], undo: true }),
    ask("star", { ids: ["m1"] }),
    ask("label", { ids: ["m1", "m2"], label: "Receipts" }),
    ask("label", { ids: ["m1", "m2"], label: "Receipts", undo: true }),
    ask("move", { ids: ["m1", "m2", "m3"], label: "Receipts" })
  ], [
    "Shall I archive 3 emails?",
    "Shall I move an email back to the inbox?",
    "Shall I move an email to the bin?",
    "Shall I take 2 emails out of the bin?",
    "Shall I mark 2 emails as spam?",
    "Shall I mark 2 emails as unread?",
    "Shall I star an email?",
    "Shall I label 2 emails Receipts?",
    "Shall I take the label Receipts off 2 emails?",
    "Shall I move 3 emails to Receipts?"
  ]);
});

test("sending a draft or forwarding goes ahead unasked only when the person asked for it; binning always may", () => {
  assert.equal(MAIL_ACTIONS["mail_drafts.send"].reversible({ personAsked: false }), false);
  assert.equal(MAIL_ACTIONS["mail_drafts.send"].reversible({ personAsked: true }), true);
  assert.equal(MAIL_ACTIONS["organise_email.bin"].reversible({}), true);
  assert.equal(MAIL_ACTIONS.forward_email.reversible({ personAsked: false }), false);
});

// D-112: an email draft a bot makes in a chat takes a record's file through the data gate with everyone who can open the
// chat, so a private table's file reaches a draft only where they all may read it (tableGuard.js refuses otherwise).
test("a draft's record files are read through the data gate with the chat's readers", async () => {
  const readers = async () => [{ person: "7", role: "member" }];
  const seen = [];
  const refused = new Error("Salaries is private, and not everyone who can open this chat may see its records.");
  const context = {
    call: {},
    userId: "5",
    chatReaders: readers,
    integrations: {
      reachableAccounts: async () => [{ id: "1", pluginId: "gmail", status: "connected", label: "pat@example.com", userId: "5" }],
      connections: { accessToken: async () => ({ accessToken: "token" }) }
    },
    apps: {
      gate: {
        recordFile: async (ctx) => {
          seen.push(ctx.chatReaders);
          throw refused;
        }
      }
    }
  };
  await assert.rejects(
    MAIL_ACTIONS["mail_drafts.create"].run(context, { subject: "Pay", attach: [{ table: "salaries", id: "1", field: "slip" }] }),
    refused
  );
  assert.deepEqual(seen, [readers]);
});
