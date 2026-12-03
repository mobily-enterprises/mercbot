import assert from "node:assert/strict";
import test, { after } from "node:test";
import { WITH_OTHERS } from "../../packages/bots/src/server/onboarding.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "./surfaceKit.mjs";

// Who may move a welcome chat's script (D-10, D-112): it is its person's own, and only the home's owners and admins
// make the home's everyone chat from it, decided when the card is answered, whatever card is there.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("a member answering a people card with Me and other people makes no everyone chat", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  await kit.onboarding.welcome(as("anna"));
  const asBen = as("ben");
  const { chat } = await kit.onboarding.welcome(asBen);
  // A card asking whether others will use the home, as an owner's chat has it (one who has since become a member).
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "home-people" });
  await knex("messages").insert({ workspace_id: homeId, conversation_id: chat.id, role: "bot", author_bot_id: chat.directBotId, kind: "choice", body: { purpose: "home-people", options: ["Just me", WITH_OTHERS], chosen: null } });
  await kit.records.chats.withTransaction(asBen, async (txOptions) => {
    const locked = await kit.records.chats.lock(chat.id, txOptions);
    const card = await kit.records.messages.latestOfKind(chat.id, "choice", txOptions);
    return kit.onboarding.choiceAnswered(locked, card, [WITH_OTHERS], txOptions);
  });
  assert.equal((await knex("conversations").where({ workspace_id: homeId, everyone: true })).length, 0);
});

test("another member can't move or name someone's welcome chat: it is not found for them", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as } = await seedHome(knex, context);
  const { chat } = await kit.onboarding.welcome(as("anna"));
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "ask-name" });
  const notFound = { statusCode: 404, code: "bots_chat_not_found" };
  await assert.rejects(kit.onboarding.advance(chat.id, "ask-name", { displayName: "Ben" }, as("ben")), notFound);
  await assert.rejects(kit.onboarding.chooseName(chat.id, "Mercbot", as("ben")), notFound);
  assert.equal((await knex("conversations").where({ id: chat.id }).first()).onboarding_step, "ask-name");
});
