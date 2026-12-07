import assert from "node:assert/strict";
import test, { after } from "node:test";
import { DESCRIBE, NO_BOTS, SHOW_TEAMS } from "../../packages/bots/src/server/onboarding.js";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "./surfaceKit.mjs";

// The bot a starter app comes with (D-277: Planner, the sample Calendar's, made as its app is installed at the home's
// first open) is the app's, not one the person added: the welcome chat still asks what the home is for, and the main
// bot doesn't announce it ("Your home's new bots are here"), as the apps tour introduces it. A bot another app comes with
// (Coach, Learn to program's) still counts and is still announced, and so is Planner added by the person in a team
// (teams.integration.test.js).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const knex = await connectTestDatabase();
after(() => knex.destroy());

/** A new home's welcome chat up to its rename, with the app bot `slug` made meanwhile, as an app's install makes it. */
async function renamedWith(context, slug) {
  const kit = await startSurfaces(knex, context);
  const { as } = await seedHome(knex, context);
  const asAnna = as("anna");
  const anne = { displayName: "anna rossi" };
  const { chat } = await kit.onboarding.welcome(asAnna);
  const started = await kit.onboarding.advance(chat.id, "start", anne, asAnna);
  await kit.onboarding.chooseName(chat.id, started.messages[1].body.options[0], asAnna);
  await kit.onboarding.advance(chat.id, "confirm", anne, asAnna);
  await kit.teams.appBot(slug, asAnna);
  return kit.onboarding.advance(chat.id, "rename", anne, asAnna);
}

test("a new home with Planner, its sample Calendar's bot, is still asked what it's for", async (context) => {
  const renamed = await renamedWith(context, "planner");
  assert.deepEqual([renamed.messages[1].body.purpose, renamed.messages[1].body.options], ["home-for", [DESCRIBE, SHOW_TEAMS, NO_BOTS]]);
  assert.equal(renamed.chat.onboardingStep, "home-for");
});

test("a new home with another app's bot isn't asked what it's for", async (context) => {
  const renamed = await renamedWith(context, "coach");
  assert.equal(renamed.messages.some((message) => message.body?.purpose === "home-for"), false);
});

/** The main bot's words in Anna's welcome chat as an app's install makes its bot `slug` in a home that has its main bot. */
async function announced(context, slug) {
  const kit = await startSurfaces(knex, context);
  const { as } = await seedHome(knex, context);
  const { chat } = await kit.onboarding.welcome(as("anna"));
  const made = await kit.teams.appBot(slug, as("anna"));
  const texts = await knex("messages").where({ conversation_id: chat.id, kind: "text" }).orderBy("id").pluck("body");
  return { made, said: texts.map((body) => body.text), told: kit.calls.told.filter((notice) => notice.event.type === "messages") };
}

test("Planner, made with the sample Calendar, isn't announced by the main bot", async (context) => {
  const { made, said, told } = await announced(context, "planner");
  assert.equal(made.name, "Planner");
  assert.deepEqual(said, []);
  assert.deepEqual(told, []);
});

test("another app's bot is still announced by the main bot", async (context) => {
  const { said } = await announced(context, "coach");
  assert.deepEqual(said, ["Your home's new bots are here: Coach. Start a chat with it whenever you like."]);
});
