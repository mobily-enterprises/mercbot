import assert from "node:assert/strict";
import test from "node:test";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";

// What the rooms memory's tools answer when there's nothing to give (roomsMemoryTools.js, D-113): a chat named that
// the turn can't read, a search that finds nothing, and read_further_back for a bot not seated in the chat. The records
// answer as the model's reader does: the bot's chats it may read are Garden alone.

/** The tools of Chef (bot 3) in Garden (chat 5), with each read of the records kept in `asked`. */
function memoryTools({ seat = { id: "3", chat_id: "5", chat_bot_id: "11" }, chatBot = null } = {}) {
  const asked = [];
  const kept = (name, answer) => async (...args) => {
    asked.push([name, ...args.slice(0, -1)]);
    return answer;
  };
  const records = {
    chats: {
      find: kept("find", null),
      byIds: kept("byIds", []),
      chatBot: kept("chatBot", chatBot),
      readFurtherBack: kept("readFurtherBack", { whole: true, moved: 0, left: 0 })
    },
    roomsMemory: {
      chatsOf: kept("chatsOf", [{ id: "5", title: "Garden" }]),
      recall: kept("recall", []),
      window: kept("window", [])
    }
  };
  const roomsMemory = {
    limits: ROOMS_MEMORY_LIMITS,
    chatOfRow: (row) => ({ id: String(row.id), title: row.title }),
    namesFor: async () => (chat) => chat.title,
    timeOf: () => "1 Dec, 09:00"
  };
  const tools = roomsMemoryToolsFor({ records, roomsMemory, seat, turn: { remembers: true, tells: true, timeZone: "UTC" }, call: {} })();
  return { tools, asked };
}

test("recall in a chat the turn can't read says so, and searches nothing", async () => {
  const { tools, asked } = memoryTools();
  assert.deepEqual(await tools.recall.execute({ words: "tomatoes", chat: "Plans" }), {
    error: "There's no chat \"Plans\" you can read from here. Leave chat out to search all of yours."
  });
  assert.deepEqual(asked, [["chatsOf", "3"]]);
});

test("read_chat of a chat the turn can't read says so, and reads nothing", async () => {
  const { tools, asked } = memoryTools();
  assert.deepEqual(await tools.readChat.execute({ chat: "Plans" }), { error: "There's no chat \"Plans\" you can read from here." });
  assert.deepEqual(await tools.readChat.execute({ chat: "77" }), { error: "There's no chat \"77\" you can read from here." });
  assert.deepEqual(asked, [["chatsOf", "3"], ["find", "77"]]);
});

test("recall that finds nothing tells the bot to try other words or everywhere", async () => {
  const { tools, asked } = memoryTools();
  assert.deepEqual(await tools.recall.execute({ words: "tomatoes" }), {
    found: "Nothing matched those words. Try other words, such as ones the chat itself would use, or everywhere: true."
  });
  assert.deepEqual(asked, [["recall", "tomatoes", { botId: "3", limit: 10 }]]);
});

test("read_further_back for a bot that isn't in the chat says so, and moves nothing", async () => {
  const working = memoryTools({ seat: { id: "3", chat_id: "5", chat_bot_id: null } });
  assert.deepEqual(await working.tools.readFurtherBack.execute({ messages: 50 }), {
    error: "You aren't in this chat, so there's nothing of yours to read further back."
  });
  assert.deepEqual(working.asked, [], "a bot with no seat here reads nothing");
  // A seat that has gone since the turn started is the same.
  const gone = memoryTools({ chatBot: null });
  assert.deepEqual(await gone.tools.readFurtherBack.execute({ messages: 50 }), {
    error: "You aren't in this chat, so there's nothing of yours to read further back."
  });
  assert.deepEqual(gone.asked, [["chatBot", "11"]]);
});
