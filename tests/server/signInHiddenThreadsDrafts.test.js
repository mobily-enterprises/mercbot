import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { buildDraftTools } from "../../packages/bots/src/server/draftTools.js";
import { HIDDEN_CODE, HIDDEN_LINK, SECRETS_HIDDEN } from "../../packages/bots/src/server/signInSecrets.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { withGmailBatches } from "../support/gmailBatch.mjs";

// D-111/D-112: every mailbox in the home is everyone's bots' to use, but a sign-in code or link stays with the person who
// connected the mailbox. search_email, read_email, forwards (signInSecrets.test.js) and new mail (mailArrivedTool.test.js)
// are proved elsewhere; these are the other two ways a bot reads a mailbox: a whole conversation, and the drafts.

/** A turn of Pat's (person 7) whose home has Pat's Gmail and the Gmail Kim (person 8) connected. */
function patsTurn() {
  const accounts = [
    { id: "1", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" },
    { id: "2", pluginId: "gmail", name: "", label: "kim@example.org", status: "connected", userId: "8" }
  ];
  const integrations = {
    reachableAccounts: async (_call, filters = {}) => accounts.filter((entry) => !filters.pluginIds || filters.pluginIds.includes(entry.pluginId)),
    connections: { accessToken: async (id) => accessOf(`key-${id}`) }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  return buildTools(turnDoubles({ approvals: {}, computer: {}, seat, integrations, call: { context: { actor: { id: "7" } } } })).tools;
}

const SUBJECT = "G-482913 is your Google verification code";
const TEXT = `Hi,\n\n${SUBJECT}.\n\nOr sign in here: https://accounts.google.com/signin/magic?token=abc`;

/** Gmail's API as a stand-in: every mailbox holds one conversation and one draft, each with the same sign-in email. */
function fakeGmail(context) {
  const original = globalThis.fetch;
  const headers = [{ name: "From", value: "Google <no-reply@accounts.google.com>" }, { name: "To", value: "x@example.org" }, { name: "Subject", value: SUBJECT }];
  const message = { id: "m1", threadId: "t1", snippet: `${SUBJECT}. Don't share it.`, payload: { mimeType: "text/plain", headers, body: { data: Buffer.from(TEXT).toString("base64url") } } };
  globalThis.fetch = withGmailBatches(async (url) => {
    const address = String(url);
    const body = address.includes("/threads/")
      ? { id: "t1", messages: [message] }
      : address.includes("/drafts?")
        ? { drafts: [{ id: "d1" }] }
        : address.includes("/drafts/")
          ? { id: "d1", message }
          : message;
    return new Response(JSON.stringify(body), { status: 200 });
  });
  context.after(() => { globalThis.fetch = original; });
}

test("read_email's whole conversation from a mailbox someone else connected hides its sign-in codes and links; the person's own shows them", async (context) => {
  fakeGmail(context);
  const tools = patsTurn();
  const kims = await tools.readEmail.execute({ id: "m1", whole: true, account: "kim@example.org" });
  assert.equal(kims.subject, `${HIDDEN_CODE} is your Google verification code`);
  assert.equal(kims.signInHidden, SECRETS_HIDDEN);
  assert.equal(kims.messages.length, 1);
  assert.doesNotMatch(JSON.stringify(kims), /482913|token=abc/u);
  assert.match(kims.messages[0].text, new RegExp(HIDDEN_LINK.replace(/[[\]]/gu, "\\$&"), "u"));
  const pats = await tools.readEmail.execute({ id: "m1", whole: true, account: "pat@example.org" });
  assert.equal(pats.subject, SUBJECT);
  assert.equal(pats.signInHidden, undefined);
  assert.match(pats.messages[0].text, /token=abc/u);
});

test("mail_drafts' list and read from a mailbox someone else connected hide sign-in codes and links; the person's own shows them", async (context) => {
  fakeGmail(context);
  const tools = patsTurn();
  const listed = await tools.mailDrafts.execute({ action: "list", account: "kim@example.org" });
  assert.deepEqual(listed.drafts, [{
    id: "d1",
    to: "x@example.org",
    subject: `${HIDDEN_CODE} is your Google verification code`,
    snippet: `${HIDDEN_CODE} is your Google verification code. Don't share it.`,
    signInHidden: SECRETS_HIDDEN
  }]);
  const read = await tools.mailDrafts.execute({ action: "read", id: "d1", account: "kim@example.org" });
  assert.equal(read.draft.signInHidden, SECRETS_HIDDEN);
  assert.doesNotMatch(JSON.stringify(read), /482913|token=abc/u);
  const own = await tools.mailDrafts.execute({ action: "read", id: "d1", account: "pat@example.org" });
  assert.equal(own.draft.subject, SUBJECT);
  assert.match(own.draft.text, /token=abc/u);
});

test("show_draft's reply to an email in a mailbox someone else connected hides a sign-in code in the card's subject; the person's own keeps it", async (context) => {
  fakeGmail(context);
  const accounts = [
    { id: "1", pluginId: "gmail", name: "", label: "pat@example.org", status: "connected", userId: "7" },
    { id: "2", pluginId: "gmail", name: "", label: "kim@example.org", status: "connected", userId: "8" }
  ];
  const integrations = { reachableAccounts: async () => accounts, connections: { accessToken: async (id) => accessOf(`key-${id}`) } };
  const app = { integrations, call: { context: { actor: { id: "7" } } }, skip: [] };
  const draftFrom = async (account) => {
    const after = [];
    const tools = buildDraftTools({ turns: {}, call: {}, conversationId: "1", viaBot: false, settleDraft: async () => ({}), appFor: () => app, after });
    await tools.showDraft.execute({ replyTo: { emailId: "m1", account }, text: "Hi,\n\nThanks.\n\nPat" });
    return after[0].body;
  };
  const kims = await draftFrom("kim@example.org");
  assert.equal(kims.subject, `Re: ${HIDDEN_CODE} is your Google verification code`);
  assert.equal(kims.inReplyTo.subject, `${HIDDEN_CODE} is your Google verification code`);
  assert.doesNotMatch(JSON.stringify(kims), /482913/u);
  const pats = await draftFrom("pat@example.org");
  assert.equal(pats.subject, `Re: ${SUBJECT}`);
  assert.equal(pats.inReplyTo.subject, SUBJECT);
});
