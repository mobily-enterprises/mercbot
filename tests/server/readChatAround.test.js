import assert from "node:assert/strict";
import test from "node:test";
import { ROOMS_MEMORY_LIMITS } from "../../packages/bots/src/server/roomsMemory.js";
import { roomsMemoryToolsFor } from "../../packages/bots/src/server/roomsMemoryTools.js";

// read_chat's "around" is a line number the model gives (roomsMemoryTools.js): one no message can have (past
// PostgreSQL's bigint) is answered in words, as a chat that isn't there is, never sent to the database to fail there.
// The window's stand-in refuses such a number as PostgreSQL does.

const LARGEST_ID = 9223372036854775807n;

test("read_chat around a line number no message can have says so, and reads nothing", async () => {
  const windows = [];
  const records = {
    chats: { find: async (id) => ({ id, title: "Garden" }) },
    roomsMemory: {
      window: async (chatId, how) => {
        if (how.around && BigInt(how.around) > LARGEST_ID) throw new Error(`value "${how.around}" is out of range for type bigint`);
        windows.push([chatId, how]);
        return [];
      }
    }
  };
  const roomsMemory = { limits: ROOMS_MEMORY_LIMITS, chatOfRow: (row) => ({ id: String(row.id), title: row.title }) };
  const tools = roomsMemoryToolsFor({ records, roomsMemory, seat: { id: "3" }, turn: { remembers: true, tells: false, timeZone: "UTC" }, call: {} })();

  assert.deepEqual(await tools.readChat.execute({ chat: "7", around: "99999999999999999999" }), {
    error: "There's no line 99999999999999999999 in that chat: give a line number recall answered."
  });
  assert.deepEqual(windows, []);
  assert.deepEqual(await tools.readChat.execute({ chat: "7", around: "12" }), { found: "There's nothing there in words." });
  assert.deepEqual(windows, [["7", { around: "12", before: 10, after: 10 }]]);
});
