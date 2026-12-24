import assert from "node:assert/strict";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { startChatTurns } from "../support/botDoubles.mjs";
import { testBot } from "../support/homes.mjs";
import { memberOptions } from "../support/botRecords.mjs";
import { withinOrFail } from "../support/within.mjs";

// An approved web step runs on the chat's computer, which saves a screenshot through its own
// database connection. Approving must finish, not wait on a lock the approval itself holds.

/** The test database's first person, and a bot of theirs named `name` (testBot), removed after the test. */
async function botOfFirstUser(context, name) {
  const knex = await connectTestDatabase();
  const userId = (await knex("users").orderBy("id").first())?.id;
  assert.ok(userId, "the test database needs a user row");
  const bot = await testBot(knex, userId, { name });
  context.after(async () => {
    await knex("bots").where({ id: bot.id }).del();
    await knex.destroy();
  });
  return { knex, userId, bot };
}

test("an approved computer step can write screenshots while it runs", async (context) => {
  const { knex, userId, bot } = await botOfFirstUser(context, "Approver");
  let actedOn = null;
  const holds = [];
  const computer = {
    status: async () => ({ state: "awake" }),
    hold: async (computerId, held) => holds.push([String(computerId), held]),
    async act(computerId) {
      actedOn = computerId;
      return { success: true };
    }
  };
  const bots = (await startChatTurns(context, { computer })).turns;
  // The bot's card, for the person it worked for (R4).
  const [card] = await knex("messages").insert({
    workspace_id: bot.workspace_id, author_bot_id: bot.id,
    conversation_id: bot.conversation_id,
    kind: "choice",
    role: "bot",
    body: { purpose: "approval", question: "Shall I?", options: ["Go ahead", "Don't do it"], multi: false, chosen: null, action: { id: "use_web_page", args: { instruction: "submit the form" } }, for: { id: String(userId), name: "Pat" } }
  }).returning("*");

  // A bound on the approval, well inside the test's own 10 s, so one that waits on its own lock fails by these words.
  const result = await withinOrFail(
    bots.chat.answerChoice(bot.conversation_id, String(card.id), ["Go ahead"], memberOptions({ userId, homeId: bot.workspace_id })),
    "approving the step (one waiting on a lock it holds itself never finishes)",
    5_000
  );
  assert.equal(result.messages[0].body.chosen, "Go ahead");
  assert.equal(result.messages[1].body.text, "Done on the web page: submit the form");
  assert.equal(String(actedOn), String(bot.conversation_id), "the computer is the chat's (D-197)");
  assert.deepEqual(holds, [[String(bot.conversation_id), false]], "answered, the card no longer holds the computer awake (D-187)");
});

test("an approved action that fails puts why on its line, for the bot to tell the person", async (context) => {
  const { knex, userId, bot } = await botOfFirstUser(context, "Unlucky");
  // No calendar is connected in this home any more (the default stand-in integrations reach none).
  const bots = (await startChatTurns(context)).turns;
  const [card] = await knex("messages").insert({
    workspace_id: bot.workspace_id, author_bot_id: bot.id, conversation_id: bot.conversation_id, kind: "choice", role: "bot",
    body: {
      purpose: "approval", question: "Shall I add Lunch?", options: ["Go ahead", "Don't do it"], multi: false, chosen: null,
      action: { id: "add_calendar_event", args: { title: "Lunch", start: "2026-12-04T13:00", end: "2026-12-04T14:00", timeZone: "UTC", attendees: [] } },
      for: { id: String(userId), name: "Pat" }
    }
  }).returning("*");
  const result = await bots.chat.answerChoice(bot.conversation_id, String(card.id), ["Go ahead"], memberOptions({ userId, homeId: bot.workspace_id }));
  assert.deepEqual([result.messages[1].body.text, result.messages[1].body.detail], [
    "That didn't work",
    "That didn't work: calendar isn't connected. Offer to connect it in Connect accounts, or use the website in your browser instead."
  ]);
});

test("a card's yes from a mailbox its connector kept for themselves since the card was made puts the refusal on its line, nothing sent", async (context) => {
  const { knex, userId, bot } = await botOfFirstUser(context, "Forwarder");
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, init) => {
    sent.push(`${init?.method || "GET"} ${url}`);
    return new Response("{}", { status: 500 });
  });
  // Sam (no one in this home's test database) connected the mailbox and keeps it for themselves.
  const sams = { id: "2", pluginId: "gmail", name: "", label: "sam@example.com", status: "connected", userId: "999999999", onlyConnectorWrites: true };
  const integrations = {
    reachableAccounts: async () => [sams],
    toolSwitches: async () => ({ skip: {}, removed: [], turnedOff: [], connected: ["gmail"] }),
    namesOf: async () => new Map([["999999999", "Sam"]]),
    appName: (id) => ({ gmail: "Gmail" })[id] || id,
    connections: { accessToken: async () => ({ accessToken: "sam" }), whenConnected: () => () => {}, github: { ready: () => false } }
  };
  const bots = (await startChatTurns(context, { integrations })).turns;
  const [card] = await knex("messages").insert({
    workspace_id: bot.workspace_id, author_bot_id: bot.id, conversation_id: bot.conversation_id, kind: "choice", role: "bot",
    body: {
      purpose: "approval", question: "Shall I forward this email to ana@example.com?", options: ["Go ahead", "Don't do it"], multi: false, chosen: null,
      action: { id: "forward_email", args: { id: "m12345", to: ["ana@example.com"], account: "sam@example.com", personAsked: false } },
      for: { id: String(userId), name: "Pat" }
    }
  }).returning("*");
  const result = await bots.chat.answerChoice(bot.conversation_id, String(card.id), ["Go ahead"], memberOptions({ userId, homeId: bot.workspace_id }));
  assert.equal(result.messages[1].body.detail,
    "That didn't work: Sam keeps Gmail sam@example.com for themselves: only they can send or change things with it. Reading it is fine.");
  assert.deepEqual(sent, [], "nothing read or sent with the kept mailbox");
});
