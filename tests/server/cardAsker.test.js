import assert from "node:assert/strict";
import test from "node:test";
import { __testables } from "../../packages/bots/src/server/botReplies.js";

// The person a turn's cards are for (R4): named as the chat's people were read for the turn, whatever type each id came
// in (a seat's from one read, the people's from another), so no second read of names is made and the card's `for` is
// always the id as a string, as mayAnswerCard compares it.
const { askerOf } = __testables;

test("a turn's asker is named from the chat's people read for it, a numeric id and a string one the same person", async () => {
  const asked = [];
  const records = { chats: { names: async (ids) => (asked.push(ids), new Map()) } };
  const present = { people: [{ user_id: 7, name: "Pat Doe" }, { user_id: "8", name: "Kim" }] };
  assert.deepEqual(await askerOf(records, { user_id: "7" }, present, {}), { id: "7", name: "Pat Doe" });
  assert.deepEqual(await askerOf(records, { user_id: 8 }, present, {}), { id: "8", name: "Kim" });
  assert.deepEqual(asked, [], "no names read again");
});

test("a turn's asker not among the people read is named by one read, and an unknown one is the person", async () => {
  const records = { chats: { names: async (ids) => new Map(ids.filter((id) => id === "9").map((id) => [id, "Lee"])) } };
  assert.deepEqual(await askerOf(records, { user_id: 9 }, null, {}), { id: "9", name: "Lee" });
  assert.deepEqual(await askerOf(records, { user_id: "10" }, { people: [] }, {}), { id: "10", name: "the person" });
});
