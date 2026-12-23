import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Why Mercbot paused a watch by itself (app_watches.pause_reason, watches.js PAUSED_BECAUSE) is one of its reasons or
// none, kept by the database as well as by the code that writes it: a reason the code would never write is refused.

const REASONS = ["table_removed", "table_private", "maker_left", "bot_archived", "chat_archived", "read_failed"];

test("a watch's pause reason is one of Mercbot's reasons or none: another is refused by the database", async (context) => {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const [person] = await knex("users")
    .insert({ auth_provider: "test", auth_provider_user_sid: `wpr-${stamp}`, email: `wpr-${stamp}@example.com`, username: `wpr${stamp}`, display_name: "Pat" })
    .returning("id");
  cleanup.after(() => knex("users").where({ id: person.id }).del());
  const [home] = await knex("workspaces").insert({ slug: `wpr-${stamp}`, name: `Watches ${stamp}`, owner_user_id: person.id, is_personal: false }).returning("id");
  cleanup.after(() => knex("workspaces").where({ id: home.id }).del());
  const [bot] = await knex("bots").insert({ made_by: person.id, workspace_id: home.id, name: "Wendy", color: "#1E86FC" }).returning("id");
  const chat = await seedChat(knex, { homeId: home.id, people: [String(person.id)], bots: [String(bot.id)] });
  const [watch] = await knex("app_watches").insert({
    workspace_id: home.id,
    chat_bot_id: chat.chatBotIds.get(String(bot.id)),
    created_by: person.id,
    name: "New deals",
    table_id: "deals",
    on: "create",
    instructions: "Summarise them.",
    cursor: knex.raw("pg_current_xact_id()")
  }).returning("id");
  const refusedBy = (pauseReason) => knex("app_watches").where({ id: watch.id }).update({ pause_reason: pauseReason })
    .then(() => null, (refusal) => refusal.constraint ?? refusal.message);
  const answers = {};
  for (const reason of [...REASONS, null, "bogus"]) answers[String(reason)] = await refusedBy(reason);
  assert.deepEqual(answers, { ...Object.fromEntries(REASONS.map((reason) => [reason, null])), null: null, bogus: "ck_app_watches_pause_reason" });
});
