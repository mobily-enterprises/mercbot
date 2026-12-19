import assert from "node:assert/strict";
import test from "node:test";
import { buildMailTools } from "../../packages/bots/src/server/mailTools.js";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// What the mail tools (D-42) refuse from the input alone: each refusal names what's missing, and comes before anything is
// asked of the mailbox and before any approval card.

/** The mail tools with Pat's Gmail connected; Gmail is never reached, and attempts are kept. */
function mailTools(context) {
  const reached = routeFetch(context, {}, {
    record: ({ url }) => url,
    otherwise: (_url, { url }) => {
      throw new Error(`Gmail isn't reached in these tests: ${url}`);
    }
  });
  const rows = [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "5" }];
  const access = { integrations: { reachableAccounts: async () => rows, connections: { accessToken: async () => accessOf("token") } }, call: {} };
  const attempts = [];
  const tools = buildMailTools({
    appFor: () => access,
    attempt: async (id, args) => {
      attempts.push([id, args]);
      return { status: "asked" };
    },
    removed: [],
    failed: (error) => ({ error: error.message }),
    account: () => undefined,
    statusLine: undefined,
    personAsked: undefined,
    untrustedMail: (text) => text
  });
  return { tools, attempts, reached };
}

test("mail_drafts refuses reading or changing a saved draft without its id, before the mailbox or a card", async (context) => {
  const { tools, attempts, reached } = mailTools(context);
  for (const action of ["read", "update", "delete", "send"]) {
    assert.deepEqual(await tools.mailDrafts.execute({ action, subject: "Friday" }), { error: "Give the draft's id; list shows them." }, action);
  }
  assert.deepEqual([attempts, reached], [[], []]);
});

test("organise_email refuses a label or a move without the label, before a card", async (context) => {
  const { tools, attempts, reached } = mailTools(context);
  for (const action of ["label", "move"]) {
    assert.deepEqual(await tools.organiseEmail.execute({ action, ids: ["m1234"] }), { error: "Say which label or folder in label." }, action);
  }
  assert.deepEqual(await tools.organiseEmail.execute({ action: "label", ids: ["m1234"], undo: true }), { error: "Say which label or folder in label." },
    "taking a label off names it too");
  assert.deepEqual([attempts, reached], [[], []]);
});

test("organise_email sorts by ids or by search words, refusing both or neither before the mailbox or a card", async (context) => {
  const { tools, attempts, reached } = mailTools(context);
  const said = { error: "Give either ids (from search_email) or query (search words matching every email to sort), not both." };
  assert.deepEqual(await tools.organiseEmail.execute({ action: "archive" }), said);
  assert.deepEqual(await tools.organiseEmail.execute({ action: "archive", ids: ["m1234"], query: "in:inbox" }), said);
  assert.deepEqual([attempts, reached], [[], []]);
});

test("organise_email moves emails back to the inbox with undo, which needs no label", async (context) => {
  const { tools, attempts } = mailTools(context);
  assert.deepEqual(await tools.organiseEmail.execute({ action: "move", ids: ["m1234"], undo: true }), { status: "asked" });
  assert.deepEqual(attempts, [["organise_email.move", { action: "move", ids: ["m1234"], undo: true, label: undefined, account: "Gmail: pat@example.com" }]]);
});

test("mail_labels refuses a rename without the new name, before the mailbox or a card", async (context) => {
  const { tools, attempts, reached } = mailTools(context);
  assert.deepEqual(await tools.mailLabels.execute({ action: "rename", name: "Receipts" }), { error: "Give the new name in newName." });
  assert.deepEqual([attempts, reached], [[], []]);
});
