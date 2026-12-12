import assert from "node:assert/strict";
import test from "node:test";
import { DONE } from "../../tools/standInModel.mjs";
import { checkTemplateEndToEnd } from "../support/templateCheck.mjs";

// The template check's wait for a pending reply (templateCheck.mjs checkTemplateEndToEnd): a reply the server answers
// pending (the bot's earlier run in the chat hasn't ended) is asked again once the checked server's bots have ended
// their work under way (`settled`, its mercbot.bots drain), and only should it still be pending, a second later. The
// routes are a stand-in answering as Mercbot's do; the players say they're done at once and the judge finds the bot got
// to work.

const TEMPLATE = Object.freeze({ slug: "tester", name: "Tester", greeting: "Hi, I'm Tester. Tell me \"sort my week\".", tables: [], fingerprint: "f-1" });
const RUN = Object.freeze({ commit: "test123", behaviour: "b-1", models: { premium: "stand-in", economy: "stand-in" }, date: "2026-12-12" });
const REPLY_BOUND_MS = 6 * 60 * 1000;
const players = {
  say: async () => DONE,
  pick: async () => assert.fail("no card is asked"),
  judge: async () => ({ workedOn: true, questionsBefore: 0, unneeded: [], why: "" })
};

/** Mercbot's routes for one home and its bot's chat, as the check calls them; `events` is what happened, in order. */
function routes(events, pendings = 1, onPending = () => {}) {
  const base = "/api/w/home";
  const chat = `${base}/chats/3`;
  const messages = [{ id: "1", kind: "text", role: "bot", body: { text: "Hi, I'm Tester. Tell me \"sort my week\"." } }];
  let replies = 0;
  const answer = (body) => ({ status: 200, body });
  return async (method, url, { json } = {}) => {
    const at = `${method} ${url}`;
    if (at === `POST ${base}/bots/from-template`) return answer({ bot: { id: "7" } });
    if (at === `POST ${base}/bots/7/direct`) return answer({ chat: { id: "3" } });
    if (at === `GET ${chat}/messages`) return answer({ messages });
    if (at === `POST ${chat}/messages`) {
      const said = { id: String(messages.length + 1), kind: "text", role: "user", body: { text: json.text } };
      messages.push(said);
      return answer({ messages: [said] });
    }
    if (at === `POST ${chat}/reply`) {
      replies += 1;
      if (replies <= pendings) {
        events.push("reply: pending");
        onPending(replies);
        return answer({ pending: true });
      }
      events.push("reply: answered");
      const reply = { id: String(messages.length + 1), kind: "text", role: "bot", body: { text: "Here's your week, sorted." } };
      messages.push(reply);
      return answer({ messages: [reply] });
    }
    if (at === `GET ${chat}/routines`) return answer({ routines: [] });
    if (at === `GET ${base}/app-data/tables?brief=true`) return answer({ tables: [] });
    return { status: 404, body: { error: `No route ${at}` } };
  };
}

test("a reply answered pending is asked again once the server's bots have settled, waiting up to the reply's bound", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-12T10:00:00Z") });
  const events = [];
  const settled = async (ms) => events.push(`settled within ${ms}`);
  const result = await checkTemplateEndToEnd({ person: { request: routes(events), home: "home" }, template: TEMPLATE, players, run: RUN, settled });
  assert.deepEqual(events, ["reply: pending", `settled within ${REPLY_BOUND_MS}`, "reply: answered"]);
  assert.deepEqual([result.passed, result.reasons, result.turns], [true, [], 1]);
});

test("a reply still pending once the server's bots have settled is asked again a second later, not at once", async (context) => {
  context.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-12T10:00:00Z") });
  const events = [];
  const settled = async (ms) => events.push(`settled within ${ms}`);
  // The second pending answer: once the check waits on its pause, the clock moves a second (setImmediate isn't held).
  const second = (reply) => reply === 2 && setImmediate(() => {
    events.push("a second passes");
    context.mock.timers.tick(1000);
  });
  const result = await checkTemplateEndToEnd({ person: { request: routes(events, 2, second), home: "home" }, template: TEMPLATE, players, run: RUN, settled });
  assert.deepEqual(events, ["reply: pending", `settled within ${REPLY_BOUND_MS}`, "reply: pending", "a second passes", "reply: answered"]);
  assert.equal(result.passed, true);
});
