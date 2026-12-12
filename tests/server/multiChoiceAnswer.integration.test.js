import assert from "node:assert/strict";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A bot's question that takes several picks (a new bot's first question one time in two, onboarding.js "intro-ask"):
// answered with Done (botCards.js answerChoice), it keeps every pick the person made, in their order, as its answer.
// Against the disposable test database, in Pat's own chat with Pat's bot.

const QUESTION = {
  purpose: "first-task",
  question: "Where should I start helping?",
  subline: "Pick as many as you like",
  multi: true,
  options: ["Research a topic", "Keep an eye on prices", "Sort out bookings"],
  openOption: "Something else",
  chosen: null
};

test("a question taking several picks keeps every pick made, in the person's order, as its answer", async (context) => {
  const kit = await startChatTurns(context);
  const { homeId, people: [pat] } = await homeOfPeople(kit, ["Pat"]);
  const [bot] = await botsOf(kit, homeId, pat, ["Picky"]);
  const { id: chat } = await seedChat(kit.knex, { homeId, direct: { userId: pat, botId: bot } });
  const card = await seedMessage(kit.knex, { homeId, chatId: chat, botId: bot, kind: "choice", body: { ...QUESTION, for: { id: pat, name: "Pat" } } });

  await kit.turns.chat.answerChoice(chat, card, ["Sort out bookings", "Research a topic"], kit.as(pat, homeId));
  assert.deepEqual((await kit.knex("messages").where({ id: card }).first()).body.chosen, ["Sort out bookings", "Research a topic"]);
});
