import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome } from "./surfaceKit.mjs";

// Every home has its everyone chat, its default room (D-294, amending D-112). Homes from before it had one only when an
// owner answered "Me and other people" in the welcome chat; the migration gives each home past its welcome (it has its
// main bot) that has none exactly one, as records.chats makeEveryoneChat makes it, leaves a home that has one as it is,
// and leaves a home whose welcome hasn't run to its welcome. A welcome chat waiting on the question that's gone moves on.
// The test database's snapshot is made after the migrations, so this file runs the migration's own `up` again on its
// copy, over homes seeded as they were before it, twice, as an unfinished run would be run again.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const migration = createRequire(import.meta.url)("../../migrations/20270124120000_everyone_chat_for_every_home.cjs");
const knex = await connectTestDatabase();
after(() => knex.destroy());

/** The migration run, then run again. */
async function migrated() {
  await migration.up(knex);
  await migration.up(knex);
}

const everyoneChatsOf = (homeId) => knex("conversations").where({ workspace_id: homeId, everyone: true }).orderBy("id");
const idOrNull = (value) => (value == null ? null : String(value));
/** A chat's people, each [person, added by], by person. */
const peopleIn = async (chatId) => (await knex("chat_people").where({ conversation_id: chatId }).orderBy("user_id"))
  .map((row) => [String(row.user_id), idOrNull(row.added_by)]);
/** A chat's bots, each [bot, position, reads from, added by], by position. */
const botsIn = async (chatId) => (await knex("chat_bots").where({ conversation_id: chatId }).orderBy("position"))
  .map((row) => [String(row.bot_id), row.position, idOrNull(row.reads_from_message_id), idOrNull(row.added_by)]);

test("a home past its welcome without an everyone chat gets one, named after it, with its active members and main bot", async (context) => {
  const { homeId, anna, ben, carla, bot } = await seedHome(knex, context, { name: "Rossi family" });
  // Carla was in the home and has left it.
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "removed" });
  const main = await bot("Mercbot", { is_main: true });
  await bot("Chef");
  await seedChat(knex, { homeId, direct: { userId: anna, botId: main } });

  await migrated();
  const made = await everyoneChatsOf(homeId);
  assert.deepEqual(made.map((row) => ({
    kind: row.kind,
    title: row.title,
    madeBy: idOrNull(row.made_by),
    onboardingStep: row.onboarding_step,
    botsJoinIn: row.bots_join_in,
    lead: row.lead_chat_bot_id,
    archivedAt: row.archived_at
  })), [{ kind: "public", title: "Rossi family", madeBy: anna, onboardingStep: null, botsJoinIn: true, lead: null, archivedAt: null }]);
  assert.deepEqual(await peopleIn(made[0].id), [[anna, anna], [ben, anna]], "its active members, added by its owner");
  assert.deepEqual(await botsIn(made[0].id), [[main, 0, null, anna]], "and its main bot alone, reading it from its start");
});

test("a home that has its everyone chat keeps it as it is", async (context) => {
  const { homeId, anna, bot } = await seedHome(knex, context);
  await bot("Mercbot", { is_main: true });
  const kept = await seedChat(knex, { homeId, everyone: true, title: "Our place", people: [anna] });

  await migrated();
  assert.deepEqual((await everyoneChatsOf(homeId)).map((row) => [String(row.id), row.title]), [[kept.id, "Our place"]]);
  assert.deepEqual(await peopleIn(kept.id), [[anna, null]], "nobody is added to it here: the home's own sync seats its people");
  assert.deepEqual(await botsIn(kept.id), []);
});

test("a home whose welcome hasn't run gets no everyone chat: its welcome makes it", async (context) => {
  const { homeId } = await seedHome(knex, context);
  await migrated();
  assert.deepEqual(await everyoneChatsOf(homeId), []);
});

test("a deleted home gets no everyone chat", async (context) => {
  const { homeId, bot } = await seedHome(knex, context);
  await bot("Mercbot", { is_main: true });
  await knex("workspaces").where({ id: homeId }).update({ deleted_at: knex.fn.now() });
  await migrated();
  assert.deepEqual(await everyoneChatsOf(homeId), []);
});

test("a welcome chat waiting on whether anyone else will use the home moves on to how the bot works", async (context) => {
  const { homeId, anna, ben, carla, bot } = await seedHome(knex, context);
  await knex("workspace_memberships").insert({ workspace_id: homeId, user_id: carla, role_sid: "member", status: "active" });
  const main = await bot("Mercbot", { is_main: true });
  const offered = await seedChat(knex, { homeId, direct: { userId: anna, botId: main }, onboardingStep: "people-offer" });
  const asked = await seedChat(knex, { homeId, direct: { userId: ben, botId: main }, onboardingStep: "home-people" });
  const other = await seedChat(knex, { homeId, direct: { userId: carla, botId: main }, onboardingStep: "home-for" });

  await migrated();
  const steps = await knex("conversations").whereIn("id", [offered.id, asked.id, other.id]).orderBy("id").pluck("onboarding_step");
  assert.deepEqual(steps, ["about", "about", "home-for"]);
});
