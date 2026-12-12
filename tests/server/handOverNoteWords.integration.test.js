import assert from "node:assert/strict";
import test from "node:test";
import { createHandOverNotes } from "../../packages/bots/src/server/handOverNotes.js";
import { botsOf, homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { seedChat, seedMessage } from "../support/chatFixtures.mjs";

// "Continue with others…" (D-114, handOverNotes.js): what the note's model reads of a message that carries files, and the
// refusal of a caller who can read a direct chat but isn't its person. Against the disposable test database, with a
// stand-in for the model that keeps what it was given.

/** Anna's direct chat with her bot Chef, and the notes with a model that keeps each call's user message. */
async function directChat(context) {
  const kit = await startChatTurns(context);
  const { homeId, people: [anna] } = await homeOfPeople(kit, ["Anna"]);
  const [chef] = await botsOf(kit, homeId, anna, ["Chef"]);
  const { id: chatId } = await seedChat(kit.knex, { homeId, direct: { userId: anna, botId: chef } });
  const calls = [];
  const notes = createHandOverNotes({
    records: kit.records,
    meter: kit.meter,
    write: async (_system, messages) => {
      calls.push(messages.map((message) => message.content).join("\n"));
      return "Continuing from my chat with Chef: the plans.";
    }
  });
  return { kit, homeId, anna, chef, chatId, notes, calls };
}

test("a message's attachments reach the note by their names, after its words", async (context) => {
  const { kit, homeId, anna, chatId, notes, calls } = await directChat(context);
  await seedMessage(kit.knex, { homeId, chatId, userId: anna, body: {
    text: "Here are the plans", authorName: "Anna", attachments: [{ name: "a.pdf", path: "/files/chat/a.pdf" }, { name: "b.png", path: "/files/chat/b.png" }]
  } });
  await seedMessage(kit.knex, { homeId, chatId, userId: anna, body: { text: "", authorName: "Anna", attachments: [{ name: "c.txt", path: "/files/chat/c.txt" }] } });

  assert.deepEqual(await notes.handOverNote(chatId, kit.as(anna, homeId)), { note: "Continuing from my chat with Chef: the plans." });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].split("\nThe chat:\n")[1].split("\n"), ["Anna: Here are the plans (attached a.pdf, b.png)", "Anna: (attached c.txt)"]);
});

test("a caller who can read a direct chat but isn't its person is refused its note", async (context) => {
  const { kit, homeId, anna, chatId, notes, calls } = await directChat(context);
  await seedMessage(kit.knex, { homeId, chatId, userId: anna, body: { text: "Dinner on Saturday", authorName: "Anna" } });
  // A home's own work, for no person: it reads the home's chats by ownership alone, so Anna's direct chat too.
  const homesWork = { context: kit.systemContext("a home's work reads its chats").forWorkspace(homeId) };
  assert.equal(String((await kit.records.chats.get(chatId, homesWork)).id), String(chatId), "it can read the chat");

  await assert.rejects(notes.handOverNote(chatId, homesWork), {
    statusCode: 403,
    code: "bots_chat_not_yours",
    message: "Only the person whose chat this is can continue it with others."
  });
  assert.deepEqual(calls, [], "no note was written");
});
