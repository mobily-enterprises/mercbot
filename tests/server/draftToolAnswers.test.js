import assert from "node:assert/strict";
import test from "node:test";
import { buildDraftTools } from "../../packages/bots/src/server/draftTools.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// The draft card's tools (draftTools.js) and what each tells the bot: a new draft names who it's for, and one sent from
// a connected mailbox names them by their email addresses; "send it" and "throw it away" said in words settle the latest
// pending draft card, as its buttons would, and with none there say so.

/** Pat's Gmail connected, for a draft sent from it; no request reaches Gmail in these tests. */
function patsMailbox(context) {
  routeFetch(context, {}, { otherwise: (url) => { throw new Error(`No request reaches an app in these tests: ${url}`); } });
  const rows = [{ id: 8, pluginId: "gmail", name: "", label: "pat@example.com", status: "connected" }];
  return { integrations: { reachableAccounts: async () => rows, connections: { accessToken: async () => accessOf("key-8") } }, reach: { userId: 7 }, skip: [] };
}

/** The tools, with `latest` as the chat's latest pending draft card, and the settles they asked for. */
function draftTools({ app = null, latest = null, settled = { messages: [] } } = {}) {
  const after = [];
  const settles = [];
  const asked = [];
  const turns = {
    latestMessage: async (conversationId, filter) => {
      asked.push([conversationId, filter]);
      return latest;
    }
  };
  const settleDraft = async (id, change) => {
    settles.push([id, change]);
    return settled;
  };
  const tools = buildDraftTools({ turns, call: {}, conversationId: "5", viaBot: false, settleDraft, appFor: () => app, after });
  return { tools, after, settles, asked };
}

test("a new draft that says nobody in to is refused, and no draft card is shown", async () => {
  const { tools, after } = draftTools();
  assert.deepEqual(await tools.showDraft.execute({ text: "Hi Kim,\n\nSee you Friday.\n\nPat" }), { error: "Say who it's for in to." });
  assert.deepEqual(after, []);
});

test("a new draft from a connected mailbox whose to holds no email address is refused, and no draft card is shown", async (context) => {
  const { tools, after } = draftTools({ app: patsMailbox(context) });
  assert.deepEqual(await tools.showDraft.execute({ to: "Kim and Ana", from: "pat@example.com", subject: "Friday", text: "Hi both,\n\nFriday?\n\nPat" }), {
    error: "Put the recipients' email addresses in to, so it can be sent from the mailbox (find_contact can look them up)."
  });
  assert.deepEqual(after, []);
});

/**
 * A home's Gmail Tony (person 8) connected and Pat's own, the turn Pat's (person 7); no request reaches Gmail in these
 * tests.
 */
function tonysMailbox(context) {
  routeFetch(context, {}, { otherwise: (url) => { throw new Error(`No request reaches an app in these tests: ${url}`); } });
  const rows = [
    { id: "2", pluginId: "gmail", name: "", label: "office@example.org", status: "connected", userId: "8" },
    { id: "3", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" }
  ];
  return {
    integrations: {
      reachableAccounts: async () => rows,
      namesOf: async (userIds) => new Map(userIds.filter((id) => id === "8").map((id) => [id, "Tony"])),
      connections: { accessToken: async () => accessOf("key-2") }
    },
    call: { context: { actor: { id: "7" } } },
    skip: []
  };
}

// The person, 18 Dec: a draft from the home's Gmail said only its address, so it read as the person's own.
test("a new draft from a mailbox someone else connected says whose it is on its card", async (context) => {
  const { tools, after } = draftTools({ app: tonysMailbox(context) });
  await tools.showDraft.execute({ to: "kim@example.com", from: "office@example.org", subject: "Friday", text: "Hi Kim,\n\nFriday?\n\nPat" });
  assert.deepEqual(after.map(({ body }) => body.mailbox), [{ app: "Gmail", address: "office@example.org", mine: false, connectedBy: "Tony" }]);
});

// The owner, 20 Dec 2026: the card names a mailbox in words, and says what tells it apart only when the person who
// connected it connected another of that app.
test("a new draft from one of two mailboxes Tony connected says what tells it apart on its card", async (context) => {
  const app = tonysMailbox(context);
  const rows = await app.integrations.reachableAccounts();
  app.integrations.reachableAccounts = async () => [...rows, { id: "4", pluginId: "gmail", name: "", label: "tony@example.org", status: "connected", userId: "8" }];
  const { tools, after } = draftTools({ app });
  await tools.showDraft.execute({ to: "kim@example.com", from: "office@example.org", subject: "Friday", text: "Hi Kim,\n\nFriday?\n\nPat" });
  assert.deepEqual(after.map(({ body }) => body.mailbox), [
    { app: "Gmail", address: "office@example.org", mine: false, connectedBy: "Tony", tellApart: "office" }
  ]);
});

test("a new draft from the person's own mailbox says it's theirs on its card", async (context) => {
  const { tools, after } = draftTools({ app: tonysMailbox(context) });
  await tools.showDraft.execute({ to: "kim@example.com", from: "pat@example.org", subject: "Friday", text: "Hi Kim,\n\nFriday?\n\nPat" });
  assert.deepEqual(after.map(({ body }) => body.mailbox), [{ app: "Gmail", address: "pat@example.org", mine: true }]);
});

test("a new draft whose via names a connected mailbox's address is sent from that mailbox", async (context) => {
  const { tools, after } = draftTools({ app: tonysMailbox(context) });
  await tools.showDraft.execute({ to: "kim@example.com", via: "office@example.org", subject: "Friday", text: "Hi Kim,\n\nFriday?\n\nPat" });
  assert.deepEqual(after.map(({ body }) => [body.from, body.via]), [["office@example.org", undefined]]);
});

test("send_draft with no draft card waiting says there's none to send, and settles nothing", async () => {
  const { tools, settles, asked } = draftTools();
  assert.deepEqual(await tools.sendDraft.execute({}), { error: "There's no draft waiting to be sent." });
  assert.deepEqual(asked, [["5", { kind: "draft", bodyStatus: "pending" }]]);
  assert.deepEqual(settles, []);
});

test("send_draft of a draft with no mailbox to send it from tells the bot to send it itself", async () => {
  const latest = { id: "78", body: { status: "pending", via: "WhatsApp on your computer", to: "Kim", text: "See you Friday." } };
  const { tools, settles } = draftTools({ latest, settled: { messages: [{ body: { ...latest.body, status: "approved" } }] } });
  assert.deepEqual(await tools.sendDraft.execute({}), { status: "approved", note: "Send it now yourself where it was meant to go, then say it's done." });
  assert.deepEqual(settles, [["78", { action: "send" }]]);
});

test("discard_draft with no draft card waiting says there's none, and settles nothing", async () => {
  const { tools, settles } = draftTools();
  assert.deepEqual(await tools.discardDraft.execute({}), { error: "There's no draft waiting." });
  assert.deepEqual(settles, []);
});

test("discard_draft throws the waiting draft card away, as its Discard button does", async () => {
  const latest = { id: "79", body: { status: "pending", from: "pat@example.com", to: "kim@example.com", text: "See you Friday." } };
  const { tools, settles, asked } = draftTools({ latest });
  assert.deepEqual(await tools.discardDraft.execute({}), {
    status: "discarded",
    note: "Nothing was sent. It was only a card in this chat, never saved in the mailbox's drafts, so there's nothing to clean up; say so in one line."
  });
  assert.deepEqual(asked, [["5", { kind: "draft", bodyStatus: "pending" }]]);
  assert.deepEqual(settles, [["79", { action: "discard" }]]);
});
