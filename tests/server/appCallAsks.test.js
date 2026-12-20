import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { createAppConnected } from "../../packages/bots/src/server/appConnected.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { turnDoubles } from "../support/botDoubles.mjs";
import { accessOf } from "../support/appKey.mjs";
import { FREE_RECORDER } from "../support/freeRecorder.mjs";
import { routeFetch } from "../support/routeFetch.mjs";
import gmail from "../../plugins/gmail/plugin.json" with { type: "json" };

// A bot's app_call of an app's action (D-164) that changes something in a connected app asks first as a pressed button
// does (D-136): the person's rules decide, and a change they'd ask about waits, here on a card in the chat for the person
// the turn works for, nothing made until they say yes. Work another bot asked for and a routine's run never count as
// the person asking (D-46, D-94), whatever the app's script says. The app's script is a stand-in that sends a Gmail draft
// through the bots' connected apps (mercbot.app-connected), as an app's scripts do; Gmail's API is a stand-in, and a
// test copy only logs a send (D-69).

// Bot 3, the Orders app's bot, in Pat's (person 7) chat 5 inside the app, its seat there 11.
const SEAT = Object.freeze({ id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } });
const call = { context: { actor: { id: "7" } } };
const DRAFT = { id: "d1", message: { payload: { mimeType: "text/plain", headers: [{ name: "To", value: "ana@example.com" }, { name: "Subject", value: "Rota" }], body: { data: "" } } } };
const QUESTION = "Shall I send the draft \"Rota\" to ana@example.com?";

/** Pat's Gmail, the one account in the home, as both the turn and the app's connected apps reach it. */
const integrations = {
  app: (id) => (id === "gmail" ? gmail : null),
  appName: () => "Gmail",
  toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
  reachableAccounts: async () => [{ id: "1", pluginId: "gmail", name: "", label: "pat@example.com", status: "connected", userId: "7" }],
  connections: { accessToken: async () => accessOf("pat") },
  connectors: { apps: () => [] }
};

/** Auto-review with no rules (only a reversible change goes ahead), or `decision` for every change; each kept in `decided`. */
function approvalsOf(decided, decision = null) {
  return {
    decide: async (action, { reversible }) => {
      decided.push(action);
      return decision ?? (reversible ? "allow" : "ask");
    }
  };
}

/**
 * The turn's tools, `turn` saying what kind of turn it is (viaBot, routineRun), whose app's script `send_rota` sends the
 * Gmail draft d1 with `input` through the connected apps, as its runner hands them the turn's asking.
 */
function ordersTurn(approvals, turn = {}) {
  const connected = createAppConnected({
    integrations, profiles: { findById: async () => null }, env: { APP_ENV: "test" }, records: { work: null, bots: null, turns: null },
    apps: null, approvals, meter: createMeter({ recorder: FREE_RECORDER })
  });
  const runTool = async (slug, tool, input, _via, options, { asks } = {}) => {
    const value = await connected.run(options, { app: "gmail", action: "mail_drafts.send", input }, "button", { made: [], waiting: [] }, asks);
    return { app: { slug, name: "Orders" }, tool, writes: true, value };
  };
  return buildTools(turnDoubles({ approvals, integrations, seat: SEAT, call, appSlug: "orders", apps: { scripts: { runTool } }, ...turn }));
}

test("a bot's app_call whose connected change the person's rules ask about leaves a card for them, and sends nothing", async (context) => {
  routeFetch(context, { "https://gmail.googleapis.com/": [200, DRAFT] }, { batches: true });
  const info = context.mock.method(console, "info", () => {});
  const turn = ordersTurn(approvalsOf([], "ask"));
  await turn.tools.appCall.execute({ tool: "send_rota", input: { id: "d1" } }, {});
  assert.deepEqual(turn.after.map(({ body }) => [body.purpose, body.action.id, body.question]), [["approval", "mail_drafts.send", QUESTION]]);
  assert.equal(info.mock.callCount(), 0, "nothing is sent, not even logged");
});

test("a bot's app_call whose connected change the person's rules allow sends it at once", async (context) => {
  routeFetch(context, { "https://gmail.googleapis.com/": [200, DRAFT] }, { batches: true });
  const info = context.mock.method(console, "info", () => {});
  const turn = ordersTurn(approvalsOf([], "allow"));
  await turn.tools.appCall.execute({ tool: "send_rota", input: { id: "d1" } }, {});
  assert.deepEqual(turn.after, [], "no card");
  assert.equal(info.mock.callCount(), 1, "the test copy logs the send it makes (D-69)");
});

test("in work another bot asked for, an app_call's connected change never counts as the person asking, whatever the script says", async (context) => {
  routeFetch(context, { "https://gmail.googleapis.com/": [200, DRAFT] }, { batches: true });
  const info = context.mock.method(console, "info", () => {});
  const turn = ordersTurn(approvalsOf([]), { viaBot: true });
  await turn.tools.appCall.execute({ tool: "send_rota", input: { id: "d1", personAsked: true } }, {});
  assert.deepEqual(turn.after.map(({ body }) => [body.action.id, body.action.args.personAsked, body.question]), [["mail_drafts.send", false, QUESTION]]);
  assert.equal(info.mock.callCount(), 0, "nothing is sent");
});

test("in a routine's run, an app_call's connected change never counts as the person asking, whatever the script says", async (context) => {
  routeFetch(context, { "https://gmail.googleapis.com/": [200, DRAFT] }, { batches: true });
  const info = context.mock.method(console, "info", () => {});
  const turn = ordersTurn(approvalsOf([]), { routineRun: true });
  await turn.tools.appCall.execute({ tool: "send_rota", input: { id: "d1", personAsked: true } }, {});
  assert.deepEqual(turn.after.map(({ body }) => [body.action.id, body.action.args.personAsked, body.question]), [["mail_drafts.send", false, QUESTION]]);
  assert.equal(info.mock.callCount(), 0, "nothing is sent");
});
