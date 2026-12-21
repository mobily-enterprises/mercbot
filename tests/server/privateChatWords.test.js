import assert from "node:assert/strict";
import test from "node:test";
import { directChatRefusal } from "../../packages/bots/src/server/botsError.js";
import { createHandOverNotes } from "../../packages/bots/src/server/handOverNotes.js";

// A chat of one person with one bot, or of two people, is a "private chat" in every word a person reads (one name for
// each thing): the bots' refusals about such a chat say so, never "direct chat". The chats are stand-ins answering as
// the records do.

test("a private chat between two people says it takes nobody else", () => {
  assert.equal(directChatRefusal({ direct_person_id: "11" }).message, "A private chat between two people takes nobody else.");
});

test("a private chat with a bot says it is one person's with one bot", () => {
  assert.equal(
    directChatRefusal({ direct_person_id: null }).message,
    "A private chat with a bot is one person's with one bot. Continue with others to bring others in."
  );
});

test("continuing a chat that isn't a private chat with a bot says only a private chat with a bot is continued", async () => {
  const notes = createHandOverNotes({
    records: { chats: { get: async () => ({ id: "3", direct_bot_id: null, direct_user_id: null }) } },
    meter: null,
    write: async () => ""
  });
  await assert.rejects(notes.handOverNote("3", { context: { actor: { id: "10" } } }), {
    statusCode: 409,
    code: "bots_chat_not_direct",
    message: "Only a private chat with a bot is continued with others. Add people to this chat instead."
  });
});
