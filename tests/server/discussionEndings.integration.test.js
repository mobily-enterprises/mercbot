import assert from "node:assert/strict";
import test from "node:test";
import { createMeter } from "../../packages/account/src/server/meter.js";
import { seedChat } from "../support/chatFixtures.mjs";
import { FREE_RECORDER, botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// How a discussion's round ends when something changes under it (D-115, discussions.js runRound), against the disposable
// test database, each test in a home of its own: a chat archived mid-round stops it (D-101), a bot archived or gone from
// the chat misses its turn while the round carries on (D-108), a home paused mid-round ends it "paused" (D-73), and a turn
// that fails ends it "failed". The model is a scripted reply; the meter prices nothing (D-272), so no cap stops a round.

/** What the paused home's meter answers, the line a paused turn leaves (botReplies.js pausedTurn). */
const PAUSED = "Bots are paused in this home: its AI budget for the month is spent.";

/**
 * A home of Pat with Pat's bots Ada, Bo and Cy in one chat, and Pat's discussion card there, proposed. Each turn runs
 * `steer.script(bot)` (its words, or a throw), kept in `turns`; `steer.paused` is what the home's meter answers.
 */
async function setup(context) {
  const steer = { script: (bot) => `${bot.name}: a point.`, paused: null };
  const turns = [];
  const meter = {
    ...createMeter({ recorder: FREE_RECORDER }),
    pausedMessage: async () => steer.paused,
    estimateNano: async () => null
  };
  const kit = await startChatTurns(context, {
    meter,
    reply: async (bot) => {
      turns.push(bot.name);
      return { text: await steer.script(bot), transcript: [] };
    }
  });
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [ada, bo, cy] = await botsOf(kit, homeId, pat, ["Ada", "Bo", "Cy"]);
  const { id: chatId } = await seedChat(kit.knex, { homeId, people: [pat], bots: [ada, bo, cy], madeBy: pat });
  const as = kit.as(pat, homeId);
  const { messages: [card] } = await kit.turns.chat.discuss(chatId, { question: "Paint the kitchen?" }, as);
  /** Start, and its round run to its end. */
  const start = async () => {
    await kit.turns.chat.startDiscussion(chatId, card.id, { rounds: 1, timeZone: "UTC" }, as);
    await kit.drain();
  };
  const cardNow = async () => {
    const { body } = await kit.knex("messages").where({ id: card.id }).first();
    return [body.status, body.ended];
  };
  const said = async () => (await kit.knex("messages").where({ conversation_id: chatId, role: "bot", kind: "text" }).orderBy("id"))
    .map((row) => row.body.text);
  return { ...kit, steer, turns, homeId, pat, ada, bo, cy, chatId, start, cardNow, said };
}

test("a chat archived mid-round ends its discussion stopped, before the next bot's turn", async (context) => {
  const { knex, steer, turns, chatId, start, cardNow, said } = await setup(context);
  steer.script = async (bot) => {
    if (bot.name === "Ada") await knex("conversations").where({ id: chatId }).update({ archived_at: knex.fn.now() });
    return `${bot.name}: a point.`;
  };
  await start();
  assert.deepEqual(await cardNow(), ["ended", "stopped"]);
  assert.deepEqual(turns, ["Ada"], "Bo and Cy never spoke");
  assert.deepEqual(await said(), ["Ada: a point."]);
});

test("a bot archived mid-round misses its turn, and the round carries on with the others", async (context) => {
  const { knex, steer, turns, bo, start, cardNow, said } = await setup(context);
  steer.script = async (bot) => {
    if (bot.name === "Ada") await knex("bots").where({ id: bo }).update({ archived_at: knex.fn.now() });
    return `${bot.name}: a point.`;
  };
  await start();
  assert.deepEqual(await cardNow(), ["waiting", null], "round 1 ran to its end");
  assert.deepEqual(turns, ["Ada", "Cy"]);
  assert.deepEqual(await said(), ["Ada: a point.", "Cy: a point."]);
});

test("a bot taken out of the chat mid-round misses its turn, and the round carries on with the others", async (context) => {
  const { knex, steer, turns, bo, chatId, start, cardNow, said } = await setup(context);
  steer.script = async (bot) => {
    if (bot.name === "Ada") {
      const seat = await knex("chat_bots").where({ conversation_id: chatId, bot_id: bo }).first("id");
      await knex("agent_runs").where({ conversation_id: seat.id }).del();
      await knex("chat_bots").where({ id: seat.id }).del();
    }
    return `${bot.name}: a point.`;
  };
  await start();
  assert.deepEqual(await cardNow(), ["waiting", null], "round 1 ran to its end");
  assert.deepEqual(turns, ["Ada", "Cy"]);
  assert.deepEqual(await said(), ["Ada: a point.", "Cy: a point."]);
});

test("a home paused mid-round ends its discussion paused, and the next bot never runs", async (context) => {
  const { knex, steer, turns, chatId, start, cardNow, said } = await setup(context);
  steer.script = (bot) => {
    if (bot.name === "Ada") steer.paused = PAUSED;
    return `${bot.name}: a point.`;
  };
  await start();
  assert.deepEqual(await cardNow(), ["ended", "paused"]);
  assert.deepEqual(turns, ["Ada"], "Bo's turn found the home paused, and Cy's never came");
  assert.deepEqual(await said(), ["Ada: a point."]);
  const lines = await knex("messages").where({ conversation_id: chatId, role: "system" }).orderBy("id");
  assert.deepEqual(lines.map((row) => row.body.text), [PAUSED], "the paused turn left the home's line in the chat");
});

test("a turn that fails ends its discussion failed, and the next bot never runs", async (context) => {
  const { steer, turns, start, cardNow, said } = await setup(context);
  steer.script = (bot) => {
    if (bot.name === "Bo") throw new Error("The stand-in turn broke.");
    return `${bot.name}: a point.`;
  };
  await start();
  assert.deepEqual(await cardNow(), ["ended", "failed"]);
  assert.deepEqual(turns, ["Ada", "Bo"], "Cy's turn never came");
  assert.deepEqual(await said(), ["Ada: a point."]);
});
