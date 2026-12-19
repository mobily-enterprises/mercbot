import assert from "node:assert/strict";
import test from "node:test";
import * as google from "../../packages/bots/src/server/googleApps.js";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { MAIL_ACTIONS, buildMailTools } from "../../packages/bots/src/server/mailTools.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { accessOf, appKey } from "../support/appKey.mjs";
import { turnDoubles } from "../support/botDoubles.mjs";
import { withGmailBatches } from "../support/gmailBatch.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// The account's key as integrations hands it over (D-96): its token, and its own paced fetch to the stand-in app.
const KEY = appKey("k");

// The rest of the mailbox (D-42), against stand-ins for Gmail's and Graph's APIs. Each call is kept, a batched one
// (Gmail's batch, Graph's $batch) as the call it carries; `calls.sent` counts the requests that reached the network.
// Its own table, not routeFetch's: it opens Graph's $batch into the calls it carries, and counts the requests sent.
function fakeApi(context, routes) {
  const calls = [];
  calls.sent = 0;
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
  installFetch(context, (url, options) => {
    calls.sent += 1;
    return standIn(url, options);
  });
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
  await assert.rejects(google.organiseEmail(KEY, "m1", { action: "label", label: "Nope" }), { message: "There's no label called Nope in this mailbox; mail_account's labels lists them." });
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
    "PUT /drafts/d1": [200, { id: "d1" }]
  });
  await google.updateDraft(KEY, "d1", { subject: "Friday dinner" });
  const update = calls.find((call) => call.method === "PUT");
  assert.equal(decoded(update.body.message.raw), "To: kim@example.com\r\nSubject: Friday dinner\r\nMIME-Version: 1.0\r\n" +
    `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("Hi Kim,\nSee you Friday.").toString("base64")}`);
});

test("Gmail: a new draft is saved with what it was given and answers Gmail's id for it", async (context) => {
  const calls = fakeApi(context, { "POST /drafts": [200, { id: "d2" }] });
  assert.deepEqual(await google.createDraft(KEY, { to: ["sam@example.com"], subject: "Hello", text: "Hi Sam" }), { id: "d2" });
  const [made] = calls;
  assert.equal(decoded(made.body.message.raw), "To: sam@example.com\r\nSubject: Hello\r\nMIME-Version: 1.0\r\n" +
    `Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from("Hi Sam").toString("base64")}`);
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
  await assert.rejects(microsoft.mailFilters(KEY), { message: "Outlook's mail rules can't be read through Mercbot; this is for Gmail. Say so in a line." });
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
  installFetch(context, async (url, options = {}) => {
    if (options.method === "POST") {
      moved.push(JSON.parse(options.body).destinationId);
      return new Response(JSON.stringify({ id: "m-moved" }), { status: 200 });
    }
    const page = Object.entries(pages).find(([start]) => String(url) === start || (start.endsWith("?") && String(url).startsWith(start) && !String(url).includes("$skip")));
    return new Response(JSON.stringify(page ? page[1] : { error: { message: "not found" } }), { status: page ? 200 : 404 });
  });

  assert.deepEqual((await microsoft.mailLabels(KEY)).labels.map((folder) => [folder.id, folder.name]), [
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

// A mailbox of more folders than a listing reads (microsoftApps.js FOLDER_LIMIT, 1,000) lists the first of them and says
// there are more beside them, as the Drive tools' lists do: never a made-up folder in the list.
test("Outlook: a mailbox of more than 1,000 folders lists the first 1,000 and says there are more, with no folder made up", async (context) => {
  const GRAPH = "https://graph.microsoft.com/v1.0/me";
  const folders = Array.from({ length: 1001 }, (_, index) => ({ id: `F${index}`, displayName: `Folder ${index}`, unreadItemCount: 0, totalItemCount: 1, childFolderCount: 0 }));
  installFetch(context, async (url) => (String(url).startsWith(`${GRAPH}/mailFolders?`)
    ? new Response(JSON.stringify({ value: folders }), { status: 200 })
    : new Response(JSON.stringify({ address: "pat@example.net", value: [] }), { status: 200 })));
  const listed = folders.slice(0, 1000).map((folder) => ({ id: folder.id, name: folder.displayName, unread: 0, total: 1 }));
  const MORE = "This mailbox has more folders than these 1000: say so, and name the one you want by its name or path.";
  assert.deepEqual(await microsoft.mailLabels(KEY), { labels: listed, more: MORE });
  const answer = await patsMailTurn().mailAccount.execute({ action: "labels", account: "pat@example.net" });
  assert.deepEqual(answer, { mailboxes: [{ account: "Outlook: pat@example.net", mine: true, labels: listed, more: MORE }] });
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
    ask("move", { ids: ["m1", "m2", "m3"], label: "Receipts" }),
    ask("label", { ids: ["m1", "m2"], label: "School", matching: "from:school.example" })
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
    "Shall I move 3 emails to Receipts?",
    'Shall I label 2 emails School (those matching "from:school.example")?'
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

/** Pat's turn (person 7) whose home has Pat's Gmail and Pat's Outlook: the turn's tools. */
function patsMailTurn() {
  const accounts = [
    { id: "1", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" },
    { id: "2", pluginId: "outlook", name: "", label: "pat@example.net", status: "connected", userId: "7" }
  ];
  const integrations = {
    reachableAccounts: async (_call, filters = {}) => accounts.filter((entry) => !filters.pluginIds || filters.pluginIds.includes(entry.pluginId)),
    connections: { accessToken: async (id) => accessOf(`key-${id}`) }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  return buildTools(turnDoubles({ computer: {}, seat, integrations, call: { context: { actor: { id: "7" } } } })).tools;
}

/**
 * Graph's search of a mailbox as a stand-in: `pages` pages of 25 messages, newest first, each a page Graph names next
 * (`@odata.nextLink`) until the last; `unread(n)` whether the nth message, from 0, is unread. Each page asked is kept.
 */
function graphSearch(context, { pages, unread }) {
  const asked = [];
  const answer = async (url) => {
    const address = new URL(String(url));
    const page = Number(address.searchParams.get("$skiptoken") || 0);
    asked.push(page);
    const value = Array.from({ length: 25 }, (_, index) => {
      const n = page * 25 + index;
      return { id: `m${n}`, subject: `Invoice ${n}`, from: { emailAddress: { address: "ar@example.com" } }, receivedDateTime: new Date(Date.UTC(2026, 10, 30) - n * 60000).toISOString(), bodyPreview: "", isRead: !unread(n) };
    });
    const next = page + 1 < pages ? { "@odata.nextLink": `https://graph.microsoft.com/v1.0/me/messages?$search=%22invoice%22&$top=25&$skiptoken=${page + 1}` } : {};
    return new Response(JSON.stringify({ value, ...next }), { status: 200 });
  };
  // A second mailbox in the same test answers through the one stand-in, which node:test takes away at its end.
  installFetch(context, answer);
  return asked;
}

test("search_email in Outlook reads on past a page whose matches is:unread left out, until it has its newest 10", async (context) => {
  // None unread on the first page; 3 on the second, 8 on the third.
  const asked = graphSearch(context, { pages: 3, unread: (n) => (n >= 30 && n < 33) || (n >= 50 && n < 58) });
  const { mailboxes } = await patsMailTurn().searchEmail.execute({ query: "invoice is:unread", account: "pat@example.net" });
  assert.deepEqual(mailboxes[0].emails.map((email) => email.id), ["m30", "m31", "m32", "m50", "m51", "m52", "m53", "m54", "m55", "m56"]);
  assert.equal(mailboxes[0].more, "These are its newest 10 matches and there may be more: narrow the search (newer_than:, before:, from:) to reach older ones.");
  assert.deepEqual(asked, [0, 1, 2]);
});

test("search_email in Outlook stops after its last page of matches and calls a short list whole, or says it stopped with more unread", async (context) => {
  const whole = graphSearch(context, { pages: 2, unread: (n) => n === 40 });
  const found = await patsMailTurn().searchEmail.execute({ query: "invoice is:unread", account: "pat@example.net" });
  assert.deepEqual([found.mailboxes[0].emails.map((email) => email.id), found.mailboxes[0].more], [["m40"], undefined]);
  assert.deepEqual(whole, [0, 1]);

  // Matches without end, none unread: it reads 4 pages (100 matches), then says there may be more.
  const endless = graphSearch(context, { pages: 1000, unread: () => false });
  const stopped = await patsMailTurn().searchEmail.execute({ query: "invoice is:unread", account: "pat@example.net" });
  assert.deepEqual(stopped.mailboxes[0].emails, []);
  assert.equal(stopped.mailboxes[0].more, "Mercbot read this mailbox's newest 100 matches for the words and stopped there, so there may be more: narrow the search (newer_than:, before:, from:) to reach older ones.");
  assert.deepEqual(endless, [0, 1, 2, 3]);
});

test("Outlook: sorting by search words lists the newest matches' ids, as many as asked, and says when more match", async (context) => {
  const asked = graphSearch(context, { pages: 1000, unread: () => true });
  assert.deepEqual(await microsoft.emailIds(KEY, "invoice", 30), { ids: Array.from({ length: 30 }, (_, index) => `m${index}`), more: true });
  assert.deepEqual(asked, [0, 1]);
});

test("Outlook: sorting by search words says more match when its pages hold exactly as many as asked and Graph names a next page", async (context) => {
  // 4 pages of 25, every one kept: 100, organise_email's most, with more behind them.
  const asked = graphSearch(context, { pages: 1000, unread: () => true });
  assert.deepEqual(await microsoft.emailIds(KEY, "invoice", 100), { ids: Array.from({ length: 100 }, (_, index) => `m${index}`), more: true });
  assert.deepEqual(asked, [0, 1, 2, 3]);
});

test("Outlook: sorting by search words calls the matches whole when its last page ends them", async (context) => {
  graphSearch(context, { pages: 4, unread: () => true });
  assert.deepEqual(await microsoft.emailIds(KEY, "invoice", 100), { ids: Array.from({ length: 100 }, (_, index) => `m${index}`), more: false });
});

test("Outlook: sorting by search words looks in the inbox unless the words name a folder, never in Sent, Deleted Items or Junk", async (context) => {
  const asked = [];
  installFetch(context, async (url) => {
    asked.push(decodeURIComponent(new URL(String(url)).pathname + new URL(String(url)).search));
    return Response.json({ value: [{ id: "m1", receivedDateTime: "2026-11-30T00:00:00Z", isRead: false }] });
  });
  await microsoft.emailIds(KEY, "invoice", 100);
  await microsoft.emailIds(KEY, "in:archive invoice", 100);
  assert.deepEqual(asked, [
    '/v1.0/me/mailFolders/inbox/messages?$search="invoice"&$top=25&$select=id,receivedDateTime,isRead',
    '/v1.0/me/mailFolders/archive/messages?$search="invoice"&$top=25&$select=id,receivedDateTime,isRead'
  ]);
});

/** Gmail's and Outlook's drafts as stand-ins: each mailbox holds `count` drafts, newest first, listed as each pages them. */
function draftsOf(context, count) {
  installFetch(context, withGmailBatches(async (url) => {
    const address = new URL(String(url));
    if (address.pathname.endsWith("/gmail/v1/users/me/drafts")) {
      const most = Number(address.searchParams.get("maxResults"));
      return Response.json({ drafts: Array.from({ length: Math.min(count, most) }, (_, n) => ({ id: `d${n}` })), ...(count > most ? { nextPageToken: "t" } : {}) });
    }
    if (address.pathname.includes("/gmail/v1/users/me/drafts/")) {
      const id = address.pathname.split("/").at(-1);
      return Response.json({ id, message: { snippet: "", payload: { headers: [{ name: "Subject", value: `Draft ${id}` }] } } });
    }
    const top = Number(address.searchParams.get("$top"));
    return Response.json({ value: Array.from({ length: Math.min(count, top) }, (_, n) => ({ id: `o${n}`, subject: `Draft o${n}` })) });
  }));
}

test("mail_drafts' list says when a mailbox has more drafts than the newest 20 it shows, in Gmail and Outlook", async (context) => {
  draftsOf(context, 25);
  const tools = patsMailTurn();
  for (const [account, first] of [["pat@example.org", "d"], ["pat@example.net", "o"]]) {
    const listed = await tools.mailDrafts.execute({ action: "list", account });
    assert.deepEqual(listed.drafts.map((draft) => draft.id), Array.from({ length: 20 }, (_, n) => `${first}${n}`), account);
    assert.equal(listed.more, "This mailbox has more drafts than these 20: say so, and that the others are in its own Drafts folder.", account);
  }
});

test("mail_drafts' list of a mailbox with exactly 20 drafts calls them all", async (context) => {
  draftsOf(context, 20);
  const tools = patsMailTurn();
  for (const account of ["pat@example.org", "pat@example.net"]) {
    const listed = await tools.mailDrafts.execute({ action: "list", account });
    assert.deepEqual([listed.drafts.length, listed.more], [20, undefined], account);
  }
});

