import assert from "node:assert/strict";
import test from "node:test";
import { buildDraftTools } from "../../packages/bots/src/server/draftTools.js";
import { accessOf } from "../support/appKey.mjs";
import { installFetch } from "../support/routeFetch.mjs";

// show_draft's reply to an email (draftTools.js): To is the email's reply-to address, else its sender's. An email with
// neither (a sender Gmail shows as a name alone) has no one to reply to: the bot is told so, and no card goes to no one.
// Gmail is a stand-in answering the email `from`, with a Reply-To header when it has `replyTo`.

function draftTools(context, from, replyTo = null) {
  const headers = [{ name: "From", value: from }, ...(replyTo ? [{ name: "Reply-To", value: replyTo }] : []), { name: "Subject", value: "Your parcel" }];
  installFetch(context, async () => new Response(JSON.stringify({
    threadId: "t1",
    payload: { headers, mimeType: "text/plain", body: { data: "" } }
  }), { status: 200, headers: { "content-type": "application/json" } }));
  const rows = [{ id: 8, pluginId: "gmail", name: "", label: "pat@example.com", status: "connected" }];
  const integrations = { reachableAccounts: async () => rows, namesOf: async () => new Map(), connections: { accessToken: async () => accessOf("key-8") } };
  const app = { integrations, reach: { userId: 7 }, skip: [] };
  const after = [];
  const tools = buildDraftTools({ turns: {}, call: {}, conversationId: "1", viaBot: false, settleDraft: async () => ({}), appFor: () => app, after });
  return { tools, after };
}

test("a reply to an email with no address to reply to is refused, and no draft card is shown", async (context) => {
  const { tools, after } = draftTools(context, "Parcel Desk");
  assert.deepEqual(await tools.showDraft.execute({ replyTo: { emailId: "m1" }, text: "Hi,\n\nThanks.\n\nPat" }), {
    error: "That email has no address to reply to: it came from \"Parcel Desk\" with no email address. Tell the person so, and " +
      "ask who to send it to if they still want to answer it."
  });
  assert.deepEqual(after, []);
});

test("a reply to an email from an address goes to that address", async (context) => {
  const { tools, after } = draftTools(context, "Parcel Desk <desk@parcels.example>");
  assert.equal((await tools.showDraft.execute({ replyTo: { emailId: "m1" }, text: "Hi,\n\nThanks.\n\nPat" })).to, "desk@parcels.example");
  assert.deepEqual([after[0].body.to, after[0].body.subject], ["desk@parcels.example", "Re: Your parcel"]);
});

test("a reply to an email with a reply-to address goes to that address, not its sender's", async (context) => {
  const { tools, after } = draftTools(context, "Parcel Desk <desk@parcels.example>", "Parcel Help <help@parcels.example>");
  assert.equal((await tools.showDraft.execute({ replyTo: { emailId: "m1" }, text: "Hi,\n\nThanks.\n\nPat" })).to, "help@parcels.example");
  assert.deepEqual([after[0].body.to, after[0].body.subject], ["help@parcels.example", "Re: Your parcel"]);
});
