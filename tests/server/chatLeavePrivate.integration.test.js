import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { chatService } from "../support/chatService.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Leaving a private room that others stay in (chatMembers.js removePerson, D-112): the chat isn't the leaver's to read
// any more, so they get `{ left: true }`, not the chat; they alone hear its members changed then, the others hear of
// its line saying they left, and still have the room, without them.

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("leaving a private room others stay in answers left, tells the leaver of its members, and the others keep it without them", async (context) => {
  const parts = await startChatRecords(knex, context);
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `leave-${randomBytes(5).toString("hex")}`, name: "Rossi", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const [chef] = await knex("bots").insert({ workspace_id: homeId, made_by: anna, name: "Chef", color: "#1E86FC" }).returning("id");
  const { chats, heard, removed } = chatService(parts);
  const asAnna = memberOptions({ userId: anna, homeId });
  const asBen = memberOptions({ userId: ben, homeId });
  const { chat: secret } = await chats.create({ kind: "private", title: "Surprise", people: [ben], bots: [String(chef.id)] }, asAnna);
  heard.length = 0;

  assert.deepEqual(await chats.leave(secret.id, asBen), { left: true });
  assert.deepEqual(heard, [
    { keys: [anna], type: "messages", chatId: secret.id },
    { keys: [ben], type: "chat", chatId: secret.id, change: "members", homeId }
  ], "the others' open pages read the line that says Ben left");
  assert.deepEqual(removed, [], "the room stays, with its computer and files");
  const { chat: kept } = await chats.get(secret.id, asAnna);
  assert.deepEqual(kept.people.map((person) => person.userId), [anna]);
  await assert.rejects(chats.get(secret.id, asBen), { statusCode: 404, code: "bots_chat_not_found" });
});
