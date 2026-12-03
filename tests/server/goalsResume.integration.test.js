import assert from "node:assert/strict";
import test from "node:test";
import { memberOptions } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { queriesDuring } from "../support/queryCount.mjs";

// A person writing again resumes a goal its bot paused to wait for them (D-48), for every bot the message is for: one
// statement for all of them (agent-runtime's goals resumePaused, a list of seats), so a message to a room of ten bots
// costs what a message to one does. A stand-in for the model; no reply runs.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a person's message resumes its bots' paused goals in one statement, for 1 bot as for 10", async (context) => {
  const kit = await startChatTurns(context, { reply: async () => ({ text: "Carrying on.", transcript: [] }) });
  const { homeId, people: [anna] } = await homeOfPeople(kit, ["Anna"]);
  const as = memberOptions({ userId: anna, homeId, role: "owner" });
  /** A Private chat of Anna's with `count` bots, each with a goal paused to wait for her. */
  const chatWith = async (count) => {
    const bots = await botsOf(kit, homeId, anna, Array.from({ length: count }, (_, index) => `Helper ${count}-${index}`));
    const chat = await seedChat(kit.knex, { homeId, kind: "private", title: `${count} bots`, people: [anna], bots });
    const seats = [...chat.chatBotIds.entries()];
    await kit.knex("agent_goals").insert(seats.map(([botId, seatId]) => ({
      conversation_id: seatId, workspace_id: homeId, bot_id: botId, user_id: anna, objective: "Plan the trip.", status: "paused"
    })));
    return { chat, seats };
  };
  const statuses = ({ seats }) => kit.knex("agent_goals").whereIn("conversation_id", seats.map(([, seatId]) => seatId)).pluck("status");
  const resumes = ({ chat }) => queriesDuring(kit.knex, () => kit.turns.chat.sendMessage(chat.id, { text: "Go on." }, as), { matching: /agent_goals/u });

  const one = await chatWith(1);
  const ten = await chatWith(10);
  const atOne = await resumes(one);
  const atTen = await resumes(ten);
  context.diagnostic(`statements on agent_goals: ${atOne} for 1 bot, ${atTen} for 10`);
  assert.equal(atTen, atOne);
  assert.deepEqual(await statuses(one), ["active"]);
  assert.deepEqual(await statuses(ten), Array(10).fill("active"), "every bot's goal carries on");
});

test("a message for one bot of the chat resumes that bot's paused goal only", async (context) => {
  const kit = await startChatTurns(context, { reply: async () => ({ text: "Carrying on.", transcript: [] }) });
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const as = memberOptions({ userId: anna, homeId, role: "owner" });
  const [ada, max] = await botsOf(kit, homeId, anna, ["Ada", "Max"]);
  const chat = await seedChat(kit.knex, { homeId, title: "Trip", people: [anna, ben], bots: [ada, max] });
  await kit.knex("agent_goals").insert([ada, max].map((botId) => ({
    conversation_id: chat.chatBotIds.get(botId), workspace_id: homeId, bot_id: botId, user_id: anna, objective: "Plan the trip.", status: "paused"
  })));
  await kit.turns.chat.sendMessage(chat.id, { text: "Ada, go on." }, as);
  const status = async (botId) => (await kit.knex("agent_goals").where({ conversation_id: chat.chatBotIds.get(botId) }).first("status")).status;
  assert.deepEqual([await status(ada), await status(max)], ["active", "paused"]);
});
