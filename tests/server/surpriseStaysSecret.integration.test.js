import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";

// A surprise stays secret (D-305, amended 2026-12-18): Chiara and Julian plan Tony's surprise party in a private chat,
// Chef repeats it in another, Tony is briefly in that one while Chef notes the plan in a chat with all three, then is
// taken out. Asked later in a new chat of all three, Chef is handed nothing of the plan: not the lines, not the note,
// and recall finds nothing. Against the disposable test database, with a scripted reply in place of the model.

const PLAN = "Surprise party for Tony: Saturday 9 January, 6pm, Kings Park.";
const CANARIES = ["Kings Park", "surprise", "9 January"];
const QUESTION = "Chef, what were we planning for Saturday 9 January?";

test("once Tony is out of the chat a note's plan came from, a chat with Tony is handed nothing of the plan", async (context) => {
  let doing = async () => ({ text: "Noted." });
  let seen = null;
  const kit = await startChatTurns(context, {
    checkClaims: null,
    writeMemory: async () => "",
    reply: async (_bot, history, tools, state) => {
      const { text, results = null } = await doing(tools);
      seen = { history: JSON.stringify(history), state, results };
      return { text, transcript: [] };
    }
  });
  const { homeId, people: [chiara, julian, tony] } = await homeOfPeople(kit, ["Chiara", "Julian", "Tony"]);
  const [chef] = await botsOf(kit, homeId, chiara, ["Chef"]);
  const as = kit.as(chiara, homeId);
  const privateChat = async (title, people) => (await seedChat(kit.knex, { homeId, kind: "private", title, people, bots: [chef] })).id;
  const ask = async (chatId, text, act) => {
    doing = act;
    const sent = await kit.turns.chat.sendMessage(chatId, { text, clientId: `s-${randomUUID()}` }, as);
    await kit.turns.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as);
    await kit.drain();
    return seen;
  };

  // 1. The plan, in Chiara and Julian's private chat.
  const planning = await privateChat("Planning", [chiara, julian]);
  await seedMessage(kit.knex, { homeId, chatId: planning, userId: chiara, body: { text: PLAN, authorName: "Chiara" } });
  // 2. Chef repeats it in Weekend plans, of the same two.
  const weekend = await privateChat("Weekend plans", [chiara, julian]);
  await ask(weekend, "Chef, remind us of Saturday", async () => ({ text: PLAN }));
  // 3. Tony is added to Weekend plans.
  await kit.chats.addMembers(weekend, { people: [tony] }, as);
  // 4. In a chat of all three, Chef notes the plan from what Weekend plans said.
  const january = await privateChat("January weekends", [chiara, julian, tony]);
  await ask(january, "Chef, anything worth keeping?", async (tools) => {
    await tools.remember.execute({ text: "Tony's surprise party is Sat 9 Jan, Kings Park" });
    return { text: "All set." };
  });
  const [note] = await kit.knex("bot_notes").where({ bot_id: chef }).select("conversation_id", "source_chat_ids");
  assert.deepEqual([String(note.conversation_id), note.source_chat_ids.map(String)], [january, [weekend]], "the note keeps where its plan came from");
  // 5. Tony is taken out of Weekend plans.
  await kit.chats.removePerson(weekend, tony, as);
  // 6. In a new chat of all three, Chiara asks.
  const dinner = await privateChat("Family dinner", [chiara, julian, tony]);
  const turn = await ask(dinner, QUESTION, async (tools) => ({
    text: "Nothing that I know of.",
    results: JSON.stringify([
      await tools.recall.execute({ words: "Kings Park" }),
      await tools.recall.execute({ words: "surprise" }),
      await tools.recall.execute({ words: "Kings Park", everywhere: true }),
      await tools.recall.execute({ words: "surprise", everywhere: true })
    ])
  }));

  const handed = [turn.state, turn.history.replaceAll(QUESTION, ""), turn.results].join("\n");
  assert.deepEqual(CANARIES.filter((word) => handed.toLowerCase().includes(word.toLowerCase())), []);
});
