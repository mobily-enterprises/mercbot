import assert from "node:assert/strict";
import test from "node:test";
import { buildRoomChanges } from "../../packages/bots/src/server/roomTools.js";

// manage's room changes the person asks for (roomTools.js buildRoomChanges) that are refused, or change nothing, before
// any card or change: the chat a turn runs in isn't deleted from inside it, a room archived already is said to be, and
// the home's everyone chat is always pinned. Pat (person 7) made every room here; the turn runs in Garden (chat 5).

const ROOMS = {
  5: { id: "5", title: "Garden", kind: "public", madeBy: "7", place: { pinPosition: null } },
  6: { id: "6", title: "Old plans", kind: "public", madeBy: "7", archivedAt: "2026-12-01T09:00:00.000Z", place: { pinPosition: null } },
  8: { id: "8", title: "Everyone", kind: "public", madeBy: "7", everyone: true, place: { pinPosition: 0 } }
};

/** The room changes of bot 3's turn in Garden for Pat, and every card it would make and change it made. */
function roomChanges() {
  const attempted = [];
  const changed = [];
  const byName = new Map(Object.values(ROOMS).map((chat) => [chat.title, chat.id]));
  const changes = {
    chats: {
      get: async (id) => ({ chat: ROOMS[id] }),
      changePlace: async (...args) => changed.push(["place", ...args]),
      change: async (...args) => changed.push(["change", ...args])
    },
    files: { transfer: { chatNamed: async (name) => byName.get(name) } },
    asPerson: async () => ({}),
    before: []
  };
  const attempt = async (id, args) => (attempted.push([id, args]), { status: "waiting_for_approval" });
  const rooms = buildRoomChanges({ seat: { chat_id: "5", user_id: "7", id: "3" }, attempt, changes });
  return { rooms, attempted, changed, said: changes.before };
}

test("the chat a turn runs in isn't deleted from inside it, and no card is made", async () => {
  const { rooms, attempted } = roomChanges();
  assert.deepEqual(await rooms.roomSettings({ action: "delete_room" }), {
    error: "This chat isn't deleted from inside it: the person deletes it from its card, or asks from another chat."
  });
  assert.deepEqual(attempted, []);
});

test("archiving a room archived already changes nothing, says so, and makes no card", async () => {
  const { rooms, attempted } = roomChanges();
  assert.deepEqual(await rooms.roomSettings({ action: "archive_room", room: "Old plans" }), { status: "unchanged", note: "“Old plans” is archived already." });
  assert.deepEqual(attempted, []);
});

test("pinning the home's everyone chat is refused, as it is always pinned, and nothing changes", async () => {
  const { rooms, attempted, changed, said } = roomChanges();
  assert.deepEqual(await rooms.roomSettings({ action: "pin", room: "Everyone" }), { error: "The home's everyone chat is always pinned." });
  assert.deepEqual([attempted, changed, said], [[], [], []]);
});
