import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { startBotRecordsForChecks } from "../support/botRecords.mjs";

// records.messages.messagesAround (D-286): the messages around one message of a chat, up to `before` just before it and
// `after` just after it, oldest first, read in a system context in any home, with the chat's other messages and other
// chats' never among them.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

async function setup(context) {
  const knex = await connectTestDatabase();
  const userId = String((await knex("users").first()).id);
  const [home] = await knex("workspaces")
    .insert({ slug: `around-${randomBytes(6).toString("hex")}`, name: "Around test", owner_user_id: userId, is_personal: false })
    .returning("id");
  const homeId = String(home.id);
  context.after(async () => {
    await knex("workspaces").where({ id: homeId }).del();
    await knex.destroy();
  });
  const { records, systemContext } = await startBotRecordsForChecks(knex, context);
  const chats = await knex("conversations")
    .insert([1, 2].map((n) => ({ workspace_id: homeId, kind: "public", title: `Chat ${n}`, made_by: userId })))
    .returning("id");
  const [chatA, chatB] = chats.map((chat) => String(chat.id));
  // 30 messages in chat A, each followed by one in chat B, so the two chats' ids interleave.
  const ids = [];
  for (let n = 0; n < 30; n += 1) {
    const rows = await knex("messages").insert([
      { workspace_id: homeId, conversation_id: chatA, role: "user", kind: "text", author_user_id: userId, body: { text: `A${n}` } },
      { workspace_id: homeId, conversation_id: chatB, role: "user", kind: "text", author_user_id: userId, body: { text: `B${n}` } }
    ]).returning("id");
    ids.push(String(rows[0].id));
  }
  const options = { context: systemContext("read a message's surroundings in any home") };
  return { records, chatA, chatB, ids, options };
}

const textsOf = (rows) => rows.map((row) => row.body.text);

test("answers up to `before` messages just before one and `after` just after it in its chat, oldest first", async (context) => {
  const { records, chatA, ids, options } = await setup(context);
  const around = await records.messages.messagesAround(chatA, ids[15], { before: 10, after: 10 }, options);
  assert.deepEqual(textsOf(around.before), ["A5", "A6", "A7", "A8", "A9", "A10", "A11", "A12", "A13", "A14"]);
  assert.equal(around.message.body.text, "A15");
  assert.equal(String(around.message.id), ids[15]);
  assert.deepEqual(textsOf(around.after), ["A16", "A17", "A18", "A19", "A20", "A21", "A22", "A23", "A24", "A25"]);
});

test("answers fewer near the chat's start and end", async (context) => {
  const { records, chatA, ids, options } = await setup(context);
  const around = await records.messages.messagesAround(chatA, ids[2], { before: 10, after: 1 }, options);
  assert.deepEqual(textsOf(around.before), ["A0", "A1"]);
  assert.deepEqual(textsOf(around.after), ["A3"]);
  const last = await records.messages.messagesAround(chatA, ids[29], { before: 0, after: 10 }, options);
  assert.deepEqual(textsOf(last.before), []);
  assert.deepEqual(textsOf(last.after), []);
});

test("answers null for a message that isn't in that chat", async (context) => {
  const { records, chatB, ids, options } = await setup(context);
  assert.equal(await records.messages.messagesAround(chatB, ids[15], { before: 10, after: 10 }, options), null);
});

test("refuses a window wider than a page of a chat", async () => {
  const { createMessageRepository } = await import("../../packages/bots/src/server/records/messageRepository.js");
  const messages = createMessageRepository({ resources: {}, systemContext: () => ({}), pushQueue: {} });
  await assert.rejects(messages.messagesAround("1", "2", { before: 101, after: 0 }, {}), RangeError);
  await assert.rejects(messages.messagesAround("1", "2", { before: 0, after: -1 }, {}), RangeError);
});
