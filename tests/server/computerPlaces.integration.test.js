import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test, { after } from "node:test";
import { computerPlaces } from "../../packages/computer/src/server/computers.js";
import { memberOptions, startChatRecords } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A computer is its chat's (D-197): its id is the chat's, its place the chat with no bot (its files are the chat's and
// the home's), and the bot that uses it is the chat's leader, to whom a coding run's report and a held computer's
// warning go. A chat the caller can't read has no computer for them. Against the disposable test database.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("a chat's computer is the chat's, and its leader is the bot that uses it", async (context) => {
  const { records, systemContext } = await startChatRecords(knex, context);
  const { placeOf, botPlaceOf, homeOf } = computerPlaces(records.directory, () => ({ context: systemContext("find the test's computers") }));
  const [anna, ben] = (await knex("users").orderBy("id").limit(2).pluck("id")).map(String);
  const [row] = await knex("workspaces").insert({ slug: `places-${randomBytes(5).toString("hex")}`, name: "Places", owner_user_id: anna, is_personal: false }).returning("id");
  const homeId = String(row.id);
  context.after(() => knex("workspaces").where({ id: homeId }).del());
  await knex("workspace_memberships").insert([
    { workspace_id: homeId, user_id: anna, role_sid: "owner", status: "active" },
    { workspace_id: homeId, user_id: ben, role_sid: "member", status: "active" }
  ]);
  const bot = async (name) => String((await knex("bots").insert({ workspace_id: homeId, made_by: anna, name, color: "#1E86FC" }).returning("id"))[0].id);
  const [tripbot, mailbot] = [await bot("Tripbot"), await bot("Mailbot")];
  const lisbon = await seedChat(knex, { homeId, kind: "private", title: "Lisbon", people: [anna], bots: [tripbot, mailbot] });
  const pick = (place) => ({ chatId: place.chatId, chatBotId: place.chatBotId, botName: place.botName });

  assert.deepEqual(await placeOf(lisbon.id), { computerId: lisbon.id, chatId: lisbon.id, chatKind: "private", archived: false, workspaceId: homeId });
  assert.equal(await homeOf(lisbon.id), homeId);
  // Tripbot, the chat's first bot, leads; Mailbot once chosen.
  assert.deepEqual(pick(await botPlaceOf(lisbon.id)), { chatId: lisbon.id, chatBotId: lisbon.chatBotIds.get(tripbot), botName: "Tripbot" });
  await knex("conversations").where({ id: lisbon.id }).update({ lead_chat_bot_id: lisbon.chatBotIds.get(mailbot) });
  assert.deepEqual(pick(await botPlaceOf(lisbon.id)), { chatId: lisbon.id, chatBotId: lisbon.chatBotIds.get(mailbot), botName: "Mailbot" });
  // Ben isn't in the private chat: it has no computer for him. A chat with no bot has no one using its computer.
  assert.equal(await placeOf(lisbon.id, memberOptions({ userId: ben, homeId })), null);
  await knex("chat_bots").where({ conversation_id: lisbon.id }).del();
  assert.equal(await botPlaceOf(lisbon.id), null);
  assert.equal((await placeOf(lisbon.id)).chatId, lisbon.id, "the computer stays the chat's");
});
