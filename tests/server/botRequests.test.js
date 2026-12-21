import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// Bots asking bots (D-46, O22), one turn's tools on their own: what an asked bot does is never the person's own request.
// The requests' steps on the database are in botRequests, botRequestLimits, botRequestCancels and botRequestServers
// (.integration.test.js).

test("work another bot asked for never counts as the person's own request", async () => {
  const seen = [];
  const approvals = {
    decide: async (_what, { reversible } = {}) => {
      seen.push(reversible);
      return reversible ? "allow" : "ask";
    }
  };
  const args = { title: "Lunch", start: "2026-11-02T12:00", guests: 0, account: "me@example.com", personAsked: true };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  const byPerson = buildTools(turnDoubles({ approvals, computer: null, seat }));
  const byBot = buildTools(turnDoubles({ approvals, computer: null, seat, viaBot: true, workingRequestId: "42" }));
  await assert.rejects(byPerson.attempt("delete_calendar_event", args), { message: "calendar isn't connected. Offer to connect it in Connect accounts, or use the website in your browser instead." }, "the person's own request runs (and fails here without a calendar)");
  const parked = await byBot.attempt("delete_calendar_event", args);
  assert.deepEqual(seen, [true, false], "the same request is only reversible when the person asked");
  assert.equal(parked.status, "waiting_for_approval");
  assert.equal(byBot.after[0].body.requestId, "42", "the card belongs to the request");
  assert.deepEqual(await byBot.tools.sendDraft.execute({}), { error: "Only the person can send this: they press Send on the card, or tell you in their own chat." });
});

test("a routine's run never counts as the person's own request, so a forward it makes waits on a card", async () => {
  const seen = [];
  const approvals = {
    decide: async (_what, { reversible } = {}) => {
      seen.push(reversible);
      return reversible ? "allow" : "ask";
    }
  };
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "public" } };
  const routine = buildTools(turnDoubles({ approvals, computer: null, seat, routineRun: true }));
  const args = { id: "msg-12345", to: ["kim@brokers.example"], account: "me@example.com", personAsked: true };
  const parked = await routine.attempt("forward_email", args);
  assert.deepEqual(seen, [false], "never reversible, whatever the model says");
  assert.equal(parked.status, "waiting_for_approval");
  const card = routine.after.find((message) => message.kind === "choice").body;
  assert.deepEqual([card.action.id, card.action.args.personAsked], ["forward_email", false]);
  assert.equal(card.question, "Shall I forward this email to kim@brokers.example?");
});

test("a calendar change counts as the person's own request only when they named the action, never for a vague one", () => {
  const seat = { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } };
  const { tools } = buildTools(turnDoubles({ computer: null, seat }));
  const said = [tools.addCalendarEvent, tools.changeCalendarEvent, tools.deleteCalendarEvent, tools.answerInvitation]
    .map((tool) => tool.inputSchema.shape.personAsked.description);
  assert.deepEqual(new Set(said), new Set([
    'True only when the person\'s own message asked for exactly this, with its details (e.g. "invite ana@example.com", "take the ' +
      "lunch off my calendar\"); false when it's your idea. A vague request never counts (\"sort out\", \"deal with\", \"handle\", " +
      "\"get … sorted\"): the person must name the action (add, invite, remove, cancel) and what it's on"
  ]));
});
