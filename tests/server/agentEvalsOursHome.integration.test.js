import assert from "node:assert/strict";
import test from "node:test";
import { homeAtWork, homeChats, makeEvalHome, makeEvalPerson } from "../../scripts/agentEvalDatabase.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Our side of the agent evals (scripts/agent-evals-ours.mjs) works as a person and in homes it makes itself on its own
// database, never as whichever user that database holds first: here they are made on this file's copy, which holds the
// three test users, as the evaluations' copy does.

/** A Knex on this file's database, and a cleanup stack for what a test makes there. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  return { knex, cleanup };
}

test("our agent evals make a person of their own, not one of the users the database already holds", async (context) => {
  const { knex, cleanup } = await setup(context);
  const before = (await knex("users").orderBy("id").select("id")).map((row) => String(row.id));
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());

  assert.equal(before.includes(userId), false);
  const person = await knex("users").where({ id: userId }).first("auth_provider", "display_name", "email");
  assert.equal(person.auth_provider, "test");
  assert.equal(person.display_name, "Eval");
  assert.match(person.email, /^eval-[0-9a-f]{8}@example\.test$/u);
});

test("our agent evals' person owns the home the folder cases' bots are made in, with its settings", async (context) => {
  const { knex, cleanup } = await setup(context);
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());

  const home = await knex("workspaces").where({ id: homeId }).first("owner_user_id", "is_personal", "name");
  assert.deepEqual({ ...home, owner_user_id: String(home.owner_user_id) }, { owner_user_id: userId, is_personal: false, name: "Eval" });
  const members = await knex("workspace_memberships").where({ workspace_id: homeId }).select("user_id", "role_sid", "status");
  assert.deepEqual(members.map((row) => ({ ...row, user_id: String(row.user_id) })), [{ user_id: userId, role_sid: "owner", status: "active" }]);
  assert.equal((await knex("workspace_settings").where({ workspace_id: homeId })).length, 1);
});

test("an app case's throwaway home is the evals' person's own, owned, with its settings", async (context) => {
  const { knex, cleanup } = await setup(context);
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  const caseHome = await makeEvalHome(knex, { userId, slug: "eval-to-do-list-1", name: "Eval to-do-list" });
  cleanup.after(() => knex("workspaces").where({ id: caseHome }).del());

  const home = await knex("workspaces").where({ id: caseHome }).first("slug", "name", "owner_user_id");
  assert.deepEqual({ ...home, owner_user_id: String(home.owner_user_id) }, { slug: "eval-to-do-list-1", name: "Eval to-do-list", owner_user_id: userId });
  const members = await knex("workspace_memberships").where({ workspace_id: caseHome }).select("user_id", "role_sid", "status");
  assert.deepEqual(members.map((row) => ({ ...row, user_id: String(row.user_id) })), [{ user_id: userId, role_sid: "owner", status: "active" }]);
  assert.equal((await knex("workspace_settings").where({ workspace_id: caseHome })).length, 1);
});

/** An app case's home, with the person's direct chat with its Builder and their Making apps chat with it. */
async function builderHome(context) {
  const { knex, cleanup } = await setup(context);
  const { userId, homeId } = await makeEvalPerson(knex);
  cleanup.after(() => knex("users").where({ id: userId }).del());
  cleanup.after(() => knex("workspaces").where({ id: homeId }).del());
  const [bot] = await knex("bots").insert({ made_by: userId, workspace_id: homeId, name: "Builder", color: "#1C1C1C", is_main: true }).returning("id");
  const botId = String(bot.id);
  const direct = await seedChat(knex, { homeId, direct: { userId, botId } });
  const making = await seedChat(knex, { homeId, kind: "private", title: "Making apps", people: [userId], bots: [botId] });
  return { knex, userId, homeId, botId, direct, making, seatOf: (chat) => chat.chatBotIds.get(botId) };
}

test("an app case's home is still at work while the Builder's goal in its Making apps chat has a round due", async (context) => {
  const { knex, userId, homeId, botId, making, seatOf } = await builderHome(context);
  await knex("agent_goals").insert({
    conversation_id: seatOf(making), workspace_id: homeId, bot_id: botId, user_id: userId, objective: "Build the app.", status: "active", round_at: new Date()
  });

  assert.equal(await homeAtWork(knex, homeId), true);
});

test("an app case's home is still at work while a bot's run in any of its chats is under way", async (context) => {
  const { knex, userId, botId, making, seatOf, homeId } = await builderHome(context);
  await knex("agent_runs").insert({ conversation_id: seatOf(making), bot_id: botId, user_id: userId });

  assert.equal(await homeAtWork(knex, homeId), true);
});

test("an app case's home is done once no goal of its chats has a round due and no run is under way", async (context) => {
  const { knex, userId, homeId, botId, direct, making, seatOf } = await builderHome(context);
  await knex("agent_goals").insert([
    { conversation_id: seatOf(direct), workspace_id: homeId, bot_id: botId, user_id: userId, objective: "Plan it.", status: "complete" },
    { conversation_id: seatOf(making), workspace_id: homeId, bot_id: botId, user_id: userId, objective: "Build it.", status: "active", round_at: null }
  ]);

  assert.equal(await homeAtWork(knex, homeId), false);
});

test("every chat of an app case's home is kept with its messages, in order", async (context) => {
  const { knex, userId, homeId, botId, direct, making } = await builderHome(context);
  await knex("messages").insert([
    { conversation_id: direct.id, workspace_id: homeId, kind: "text", role: "user", author_user_id: userId, body: { text: "Make me an app." } },
    { conversation_id: making.id, workspace_id: homeId, kind: "text", role: "bot", author_bot_id: botId, body: { text: "Building it." } },
    { conversation_id: making.id, workspace_id: homeId, kind: "text", role: "bot", author_bot_id: botId, body: { text: "Done." } }
  ]);

  const kept = await homeChats(knex, homeId);
  assert.deepEqual(kept.map(({ chat, messages }) => [String(chat.id), messages.map((message) => message.body.text)]), [
    [String(direct.id), ["Make me an app."]],
    [String(making.id), ["Building it.", "Done."]]
  ]);
});
