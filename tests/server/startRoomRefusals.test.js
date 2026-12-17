import assert from "node:assert/strict";
import test from "node:test";
import { buildRoomTools } from "../../packages/bots/src/server/roomTools.js";

// start_room's own refusals (roomTools.js, D-122), answered to the bot with no card for the person: a name or a brief
// of only spaces (its input's length check lets those through), and a person's name two of the home's members share.

/**
 * Mercbot (bot 3) in Pat's (person 7) chat, in a home whose members are Pat and two people called Sam; the records
 * answer as the home's directory and members would. Each action start_room attempts is kept.
 */
function roomTools() {
  const attempted = [];
  const records = {
    directory: { botNamed: async (name) => (name.trim().toLowerCase() === "mercbot" ? { id: "3", name: "Mercbot", archivedAt: null } : null) },
    chats: {
      names: async (ids) => new Map(ids.map((id) => [id, { 7: "Pat", 8: "Sam", 9: "Sam" }[id]])),
      membersCalled: async (wanted) => (wanted.some((name) => name.trim().toLowerCase() === "sam") ? [{ id: "8", name: "Sam" }, { id: "9", name: "Sam" }] : [])
    }
  };
  const seat = { id: "3", name: "Mercbot", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } };
  const tools = buildRoomTools({
    records,
    seat,
    call: {},
    attempt: async (actionId, args) => {
      attempted.push([actionId, args]);
      return { status: "waiting_for_approval" };
    }
  });
  return { tools, attempted };
}

test("start_room naming a person two of the home's members are called asks which one, and shows no card", async () => {
  const { tools, attempted } = roomTools();
  assert.deepEqual(await tools.startRoom.execute({ title: "Garden", brief: "Plan the beds.", people: ["sam"] }), {
    error: "More than one person in this home is called \"sam\". Ask the person which one they mean."
  });
  assert.deepEqual(attempted, []);
});

test("start_room with a name of only spaces is refused, and shows no card", async () => {
  const { tools, attempted } = roomTools();
  assert.deepEqual(await tools.startRoom.execute({ title: "   ", brief: "Plan the beds." }), { error: "Give the room a name." });
  assert.deepEqual(attempted, []);
});

test("start_room with a brief of only spaces is refused, and shows no card", async () => {
  const { tools, attempted } = roomTools();
  assert.deepEqual(await tools.startRoom.execute({ title: "Garden", brief: " \n " }), {
    error: "Write the brief: what the room is for, from this conversation."
  });
  assert.deepEqual(attempted, []);
});
