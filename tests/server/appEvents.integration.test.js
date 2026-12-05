import assert from "node:assert/strict";
import test from "node:test";
import { createAppEvents } from "../../packages/bots/src/server/appEvents.js";
import { homeOfPeople, startChatTurns } from "../support/botDoubles.mjs";
import { memberOptions } from "../support/botRecords.mjs";

// An event an app told of on its stream (D-265: a Vibe64 session asking something), the bots' side, on the test
// database: it goes to the person who connected the account, as a line from the home's main bot in their own chat with
// it, the same chat each time, unread for them and queued for their devices, its link a button to the app's page; no
// one else in the home sees it. vibe64Connector.integration.test.js has the stream's side.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("an app's event reaches the person who connected it, in their own chat with the home's main bot, unread and on their devices", async (context) => {
  const kit = await startChatTurns(context, { reply: async (bot) => ({ text: `${bot.name} here.`, transcript: [] }) });
  const { homeId, people: [pat, kim] } = await homeOfPeople(kit, ["Pat", "Kim"]);
  const heard = [];
  const notices = { publishEach: async (topic, keys, event) => heard.push({ topic, keys, event }) };
  const events = createAppEvents({ records: kit.records, systemContext: kit.systemContext, notices });
  const account = { id: "51", pluginId: "vibe64", userId: kim, workspaceId: homeId };
  const app = { id: "vibe64", name: "Vibe64" };

  await events.deliver({ account, app, kind: "event", text: "Vibe64: The vault session is asking you something", link: "https://acme.vibe64.example/s/vault-1", detail: "Vibe64 told of an event: …" });
  await events.deliver({ account, app, kind: "request", text: "Vibe64: Confirm: save the vault session", link: "https://acme.vibe64.example/requests/req-1", detail: "Vibe64 asked: …" });

  const main = await kit.knex("bots").where({ workspace_id: homeId }).first("id", "name");
  assert.equal(main.name, "Mercbot", "the home's main bot, made for it");
  const chats = await kit.knex("conversations").where({ workspace_id: homeId, direct_bot_id: main.id }).select("id", "direct_user_id");
  assert.deepEqual(chats.map((chat) => String(chat.direct_user_id)), [kim], "Kim's own chat with it, the same both times; none of Pat's");
  const said = await kit.knex("messages").where({ conversation_id: chats[0].id }).orderBy("id").select("role", "kind", "author_bot_id", "body");
  assert.deepEqual(said.map((row) => ({ role: row.role, kind: row.kind, by: String(row.author_bot_id), body: row.body })), [
    {
      role: "bot",
      kind: "event",
      by: String(main.id),
      body: { text: "Vibe64: The vault session is asking you something", detail: "Vibe64 told of an event: …", link: "https://acme.vibe64.example/s/vault-1", linkText: "Open Vibe64", app: "vibe64" }
    },
    {
      role: "bot",
      kind: "event",
      by: String(main.id),
      body: { text: "Vibe64: Confirm: save the vault session", detail: "Vibe64 asked: …", link: "https://acme.vibe64.example/requests/req-1", linkText: "Answer on Vibe64", app: "vibe64" }
    }
  ]);
  const chatId = String(chats[0].id);
  assert.equal((await kit.chats.get(chatId, memberOptions({ userId: kim, homeId }))).chat.place.unread, true, "unread for Kim");
  const queued = await kit.knex("push_queue").where({ chat_id: chats[0].id }).select("user_id", "kind");
  assert.deepEqual(queued.map((row) => [String(row.user_id), row.kind]), [[kim, "messages"], [kim, "messages"]], "on Kim's devices");
  assert.deepEqual(heard, [
    { topic: "bots", keys: [kim], event: { type: "messages", chatId } },
    { topic: "bots", keys: [kim], event: { type: "messages", chatId } }
  ]);
  await assert.rejects(kit.chats.get(chatId, memberOptions({ userId: pat, homeId })), (error) => error.statusCode === 404, "Pat can't open Kim's");
});
