import assert from "node:assert/strict";
import test from "node:test";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { newHome, newPeople, newStamp } from "../support/homes.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The rules that keep one row where two writers on two servers (D-15) could each make one, kept by the database's
// unique indexes: whatever writes second, at once or later, is refused there, naming the index, and a row the rule
// doesn't cover is still written.

/** A home of its own with two people and a bot, gone when the test ends. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const stamp = newStamp();
  const [sam, kim] = await newPeople({ knex, cleanup }, ["Sam", "Kim"], { stamp });
  const { homeId } = await newHome({ knex, cleanup }, sam, { ownerMember: false, name: `One ${stamp}`, slug: "one", stamp });
  const [bot] = await knex("bots").insert({ made_by: sam, workspace_id: homeId, name: "Scout", color: "#1E86FC" }).returning("id");
  return { knex, homeId, sam, kim, botId: String(bot.id) };
}

/** What refused writing `row` into `table`: `{ code, constraint }`, or null when it was written. */
async function refusal(knex, table, row) {
  const error = await knex(table).insert(row).then(() => null, (refused) => refused);
  return error ? { code: error.code, constraint: error.constraint ?? null } : null;
}

const UNIQUE = (constraint) => ({ code: "23505", constraint });

test("no two people of a home are confirmed as one user of one organisation at an app: the second confirmed is refused by the database", async (context) => {
  const f = await setup(context);
  const [account] = await f.knex("plugin_accounts").insert({ workspace_id: f.homeId, user_id: f.sam, plugin_id: "sedna", name: "Desk" }).returning("id");
  const pick = (userId, org, status) => ({
    workspace_id: f.homeId, account_id: account.id, user_id: userId, org, app_user_id: "203", app_user_name: "Sam Poe", status
  });
  assert.equal(await refusal(f.knex, "plugin_account_people", pick(f.sam, "acme", "confirmed")), null);
  assert.deepEqual(await refusal(f.knex, "plugin_account_people", pick(f.kim, "acme", "confirmed")), UNIQUE("ix_plugin_account_people_confirmed"));
  // Asking to be that user waits for an owner or admin, who can't then confirm it.
  assert.equal(await refusal(f.knex, "plugin_account_people", pick(f.kim, "acme", "asked")), null);
  await assert.rejects(
    f.knex("plugin_account_people").where({ account_id: account.id, user_id: f.kim }).update({ status: "confirmed" }),
    UNIQUE("ix_plugin_account_people_confirmed")
  );
});

test("the same user id in another organisation is another user: a person confirmed as it there is written", async (context) => {
  const f = await setup(context);
  const [account] = await f.knex("plugin_accounts").insert({ workspace_id: f.homeId, user_id: f.sam, plugin_id: "sedna", name: "Desk" }).returning("id");
  const pick = (userId, org) => ({
    workspace_id: f.homeId, account_id: account.id, user_id: userId, org, app_user_id: "203", app_user_name: "Sam Poe", status: "confirmed"
  });
  assert.equal(await refusal(f.knex, "plugin_account_people", pick(f.sam, "acme")), null);
  assert.equal(await refusal(f.knex, "plugin_account_people", pick(f.kim, "globex")), null);
});

test("a card said yes to writes one entry of common knowledge: a second from the same card is refused by the database", async (context) => {
  const f = await setup(context);
  const [chat] = await f.knex("conversations").insert({ workspace_id: f.homeId, kind: "public", title: "Family", made_by: f.sam }).returning("id");
  const cards = await f.knex("messages").insert([1, 2].map(() => ({
    workspace_id: f.homeId, conversation_id: chat.id, author_bot_id: f.botId, role: "bot", kind: "choice", body: JSON.stringify({ purpose: "approval" })
  }))).returning("id");
  const entry = (cardId, text) => ({ workspace_id: f.homeId, text, by_user_id: f.sam, via_bot_id: f.botId, from_conversation_id: chat.id, card_id: cardId });
  assert.equal(await refusal(f.knex, "common_knowledge", entry(cards[0].id, "We're away in August.")), null);
  assert.deepEqual(await refusal(f.knex, "common_knowledge", entry(cards[0].id, "We're away in August.")), UNIQUE("common_knowledge_card_unique"));
  assert.equal(await refusal(f.knex, "common_knowledge", entry(cards[1].id, "The bins go out on Tuesday.")), null, "another card's entry");
  assert.equal(await refusal(f.knex, "common_knowledge", entry(null, "Written before cards.")), null, "and entries with no card");
  assert.equal(await refusal(f.knex, "common_knowledge", entry(null, "Written before cards too.")), null);
});

test("a person allows a bot a GitHub repository always once: a second always is refused by the database, while yeses for tasks are written", async (context) => {
  const f = await setup(context);
  const [chat] = await f.knex("conversations").insert({ workspace_id: f.homeId, kind: "private", title: "Desk", made_by: f.sam }).returning("id");
  const [seat] = await f.knex("chat_bots").insert({ conversation_id: chat.id, workspace_id: f.homeId, bot_id: f.botId, position: 0 }).returning("id");
  const grant = (userId, extra = {}) => ({ workspace_id: f.homeId, bot_id: f.botId, user_id: userId, repository_id: 77, full_name: "acme/site", ...extra });
  const task = () => ({ chat_bot_id: seat.id, expires_at: new Date(Date.now() + 3600000).toISOString() });
  assert.equal(await refusal(f.knex, "bot_github_repos", grant(f.sam)), null);
  assert.deepEqual(await refusal(f.knex, "bot_github_repos", grant(f.sam, { full_name: "acme/site-renamed" })), UNIQUE("ux_bot_github_repos_always"));
  assert.equal(await refusal(f.knex, "bot_github_repos", grant(f.kim)), null, "another person's always for it");
  assert.equal(await refusal(f.knex, "bot_github_repos", grant(f.sam, task())), null, "a task's yes beside the always");
  assert.equal(await refusal(f.knex, "bot_github_repos", grant(f.sam, task())), null, "and another task's");
});
