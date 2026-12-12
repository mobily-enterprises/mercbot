import assert from "node:assert/strict";
import test from "node:test";
import * as microsoft from "../../packages/bots/src/server/microsoftApps.js";
import { appKey } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// mail_drafts' update, delete and send in Outlook take a message's id: one that isn't a draft (an email the person
// received or sent) is refused before anything is changed, deleted or sent (microsoftApps.js readDraft).

/** Graph's stand-in for one ordinary email m1, whose change, delete and send would all succeed; keeps "METHOD path". */
function ordinaryEmail(context) {
  const asked = ({ method, url }) => `${method} ${new URL(url).pathname}`;
  return routeFetch(context, {
    "GET /v1.0/me/messages/m1": [200, { id: "m1", isDraft: false, subject: "Your invoice", toRecipients: [], body: { content: "Paid." } }],
    "PATCH /v1.0/me/messages/m1": [200, { id: "m1", subject: "Changed" }],
    "DELETE /v1.0/me/messages/m1": [204, null],
    "POST /v1.0/me/messages/m1/send": [202, null]
  }, { match: (pattern, request) => pattern === asked(request), record: asked, headers: { "content-type": "application/json" } });
}

const NOT_A_DRAFT = { message: "That message isn't a draft." };

test("an Outlook message that isn't a draft is never deleted as one", async (context) => {
  const calls = ordinaryEmail(context);
  await assert.rejects(microsoft.deleteDraft(appKey("k"), "m1"), NOT_A_DRAFT);
  assert.deepEqual(calls, ["GET /v1.0/me/messages/m1"]);
});

test("an Outlook message that isn't a draft is never sent as one", async (context) => {
  const calls = ordinaryEmail(context);
  await assert.rejects(microsoft.sendDraft(appKey("k"), "m1"), NOT_A_DRAFT);
  assert.deepEqual(calls, ["GET /v1.0/me/messages/m1"]);
});

test("an Outlook message that isn't a draft is never changed as one", async (context) => {
  const calls = ordinaryEmail(context);
  await assert.rejects(microsoft.updateDraft(appKey("k"), "m1", { subject: "Changed" }), NOT_A_DRAFT);
  assert.deepEqual(calls, ["GET /v1.0/me/messages/m1"]);
});
