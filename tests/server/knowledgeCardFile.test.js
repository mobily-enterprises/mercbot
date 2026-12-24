import assert from "node:assert/strict";
import test from "node:test";
import { BOT_CARD_ACTIONS, KNOWLEDGE_FILE_BYTES } from "../../packages/bots/src/server/hireTools.js";

// The add_knowledge card's yes for another bot copies a chat file into that bot's Knowledge folder (hireTools.js): read
// from the file opened, its size as opened told before any of it is read, so a file of any size a bot's command made
// never fills the server's memory. The file store is a stand-in answering as files.store.readBytes does.

/** The card's context: Pat (7), who made bot 9, says yes in a chat whose bot is 3; the store's reads and writes kept. */
function cardContext(answer) {
  const reached = [];
  const store = {
    readBytes: async (_place, file, how) => (reached.push(["readBytes", file, how.most]), answer),
    write: async (_place, at) => (reached.push(["write", at]), true),
    settle: async () => reached.push(["settle"]),
    botPlace: (place) => place
  };
  return {
    reached,
    context: {
      botChanges: { addKnowledge: async (botId, piece) => reached.push(["addKnowledge", botId, piece.file]) },
      bots: { get: async () => ({ id: "9", name: "Baker", made_by: "7" }) },
      userId: "7",
      call: { context: { actor: { id: "7" } } },
      files: { store },
      place: { homeId: "1", botId: "3", chatId: "5" }
    }
  };
}

const ARGS = { botId: "9", botName: "Baker", file: "/files/chat/huge.log" };

test("a file over the most a bot's knowledge takes is refused in words at the yes, nothing copied or added", async () => {
  const { context, reached } = cardContext({ bytes: null, size: 6 * 1024 * 1024 * 1024 });
  const line = await BOT_CARD_ACTIONS.add_knowledge.run(context, ARGS);
  assert.deepEqual(line.body, {
    text: "Baker wasn't given it",
    detail: `huge.log is 6144 MB, more than the ${KNOWLEDGE_FILE_BYTES / 1024 / 1024} MB a bot's knowledge takes from one file.`
  });
  assert.deepEqual(reached, [["readBytes", "/files/chat/huge.log", KNOWLEDGE_FILE_BYTES]], "only its size was read");
});

test("a file within the most is copied as read from it opened, then added", async () => {
  const { context, reached } = cardContext({ bytes: Buffer.from("Open 8 to 4."), size: 12 });
  await BOT_CARD_ACTIONS.add_knowledge.run(context, ARGS);
  assert.deepEqual(reached, [
    ["readBytes", "/files/chat/huge.log", KNOWLEDGE_FILE_BYTES],
    ["write", "/files/bot/Knowledge/huge.log"],
    ["settle"],
    ["addKnowledge", "9", "/files/bot/Knowledge/huge.log"]
  ]);
});
