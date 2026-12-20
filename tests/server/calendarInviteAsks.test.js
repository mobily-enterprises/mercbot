import assert from "node:assert/strict";
import test from "node:test";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { routeFetch } from "../support/routeFetch.mjs";

// Invitations and the person's own request (calendarTools.js, botActions.js, D-311): an invitation from a calendar someone
// else in the home connected asks first even when the person asked for it, and one whose addresses the person's latest
// message doesn't name isn't their own request, so it asks too; from their own calendar, with every address named, it
// goes ahead. Approvals answer as auto-review does with no rules (only a reversible action goes ahead); Google's API is
// a stand-in, and a test copy only logs an invitation (D-69).

// Bot 3's turn for person 7 in its private chat 5 of home 1, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });
const LUNCH = Object.freeze({
  acknowledgement: "", title: "Lunch", start: "2026-11-04T13:00", end: "2026-11-04T14:00", timezone: "Australia/Perth", personAsked: true
});

/**
 * The turn's tools with one Google Calendar, sam@example.com (or with `mail`, its Gmail), connected by `connectedBy`
 * (person 7 is the one the turn works for, person 8 is Sam), the person's latest message in the chat `said`, and their
 * Auto-review on unless `autoReview` is false.
 */
function calendarTurn(context, { connectedBy, said, autoReview = true, mail = false }) {
  routeFetch(context, {
    "/calendarList": [200, { items: [{ id: "primary", summary: "Sam", primary: true, timeZone: "Australia/Perth" }] }],
    // An event added with no guests, which a test copy really adds (D-69).
    "POST /calendars/primary/events": [200, {
      id: "e1", summary: "Lunch", htmlLink: "https://calendar.google.com/e1",
      start: { dateTime: "2026-11-04T13:00:00+08:00" }, end: { dateTime: "2026-11-04T14:00:00+08:00" }
    }],
    // A draft "Rota", to Ana, in the Gmail.
    "/drafts/d1": [200, { id: "d1", message: { id: "m1", payload: { headers: [{ name: "Subject", value: "Rota" }, { name: "To", value: "ana@example.com" }] } } }]
  });
  const integrations = {
    reachableAccounts: async () => [
      mail
        ? { id: "2", pluginId: "gmail", name: "", label: "sam@example.com", status: "connected", userId: connectedBy }
        : { id: "1", pluginId: "google-calendar", name: "", label: "sam@example.com", status: "connected", userId: connectedBy }
    ],
    namesOf: async () => new Map([["8", "Sam"]]),
    connections: { accessToken: async () => accessOf("sam") }
  };
  // Auto-review off lets anything through that no rule stops, as the person's own setting does.
  const approvals = { decide: async (_action, { reversible }) => (reversible || !autoReview ? "allow" : "ask") };
  const doubles = turnDoubles({ approvals, computer: null, integrations, seat: SEAT, call: { context: { actor: { id: "7" } } } });
  const latestMessage = async (_chat, wanted) => (wanted.role === "user" ? { id: "40", body: { text: said } } : null);
  doubles.records = { ...doubles.records, turns: { ...doubles.records.turns, latestMessage } };
  return buildTools(doubles);
}

const WAITING = {
  status: "waiting_for_approval",
  note: "Nothing has been done yet. The user has a card to approve or decline it; tell them briefly what you'd do and that it's waiting for their OK."
};

test("an invitation from a calendar someone else connected asks first even when the person asked for it, naming whose it is", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "8", said: "Add lunch on Wednesday at 1pm and invite ana@example.com" });
  assert.deepEqual(await turn.tools.addCalendarEvent.execute({ ...LUNCH, attendees: ["ana@example.com"] }), WAITING);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I add \"Lunch\" (2026-11-04 13:00) to the home's Google Calendar Sam connected and invite ana@example.com?"
  ]);
});

test("an invitation to addresses the person's message doesn't name asks first, whatever the bot said", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "7", said: "Get Sam and Priya sorted for lunch on Wednesday" });
  assert.deepEqual(await turn.tools.addCalendarEvent.execute({ ...LUNCH, attendees: ["sam@example.com", "priya@example.com"] }), WAITING);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I add \"Lunch\" (2026-11-04 13:00) to your calendar, which the home shares, and invite sam@example.com, priya@example.com?"
  ]);
});

test("an invitation from the person's own calendar to the addresses they named goes ahead", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "7", said: "Add lunch on Wednesday at 1pm and invite ana@example.com" });
  const done = await turn.tools.addCalendarEvent.execute({ ...LUNCH, attendees: ["ana@example.com"] });
  assert.equal(done.status, "done");
  assert.deepEqual(turn.after, [], "no card");
  assert.deepEqual(turn.before.map((line) => line.body.text), ["Added \"Lunch\" to your calendar, which the home shares"]);
});

test("a change in a calendar someone else connected asks even when the person has Auto-review off", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "8", said: "Add lunch on Wednesday at 1pm", autoReview: false });
  const { attendees: _none, ...lunch } = LUNCH;
  assert.deepEqual(await turn.tools.addCalendarEvent.execute(lunch), WAITING);
  assert.deepEqual(turn.after.map((card) => card.body.question), [
    "Shall I add \"Lunch\" (2026-11-04 13:00) to the home's Google Calendar Sam connected?"
  ]);
});

test("sending a draft from a mailbox someone else connected asks even when the person asked and has Auto-review off", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "8", said: "Send the rota draft", autoReview: false, mail: true });
  assert.deepEqual(await turn.tools.mailDrafts.execute({ action: "send", acknowledgement: "", id: "d1", personAsked: true }), WAITING);
  assert.equal(turn.after.length, 1, "one card");
});

test("the person who connected the calendar changing it, with Auto-review off, gets no card", async (context) => {
  const turn = calendarTurn(context, { connectedBy: "7", said: "Add lunch on Wednesday at 1pm", autoReview: false });
  const { attendees: _none, ...lunch } = LUNCH;
  assert.equal((await turn.tools.addCalendarEvent.execute(lunch)).status, "done");
  assert.deepEqual(turn.after, [], "no card");
});
