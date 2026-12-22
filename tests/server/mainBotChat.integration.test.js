import assert from "node:assert/strict";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Everyone has a chat with Mercbot (the plan's item 4, G-3): someone added to a home before their first visit has no
// welcome chat, since their first visit finds the home's rooms and opens the shell on them. Amazing mode makes their chat
// with the home's main bot as the home opens, through a bot's [Message] path (POST /bots/:botId/direct): made once, theirs
// alone, the main bot greeting them as any bot greets a person it meets (intro-greet), never the home's setup script.

const knex = await connectTestDatabase();
after(() => knex.destroy());

test("a person with no chat with the home's main bot has one made by its [Message], theirs alone, greeting them", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, ben, as } = await seedHome(knex, context);
  const { chat: annas } = await kit.onboarding.welcome(as("anna"));
  const main = annas.directBotId;
  assert.equal((await knex("conversations").where({ workspace_id: homeId, direct_bot_id: main, direct_user_id: ben })).length, 0,
    "Ben is in the home's everyone chat, with no chat with its main bot");

  const { chat } = await kit.chats.direct(main, as("ben"));
  assert.deepEqual(
    { kind: chat.kind, directBotId: chat.directBotId, people: chat.people.map((person) => person.userId), onboardingStep: chat.onboardingStep },
    { kind: "private", directBotId: main, people: [ben], onboardingStep: "intro-greet" }
  );
});

test("a home opening on several pages at once makes the person one chat with the main bot", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, ben, as } = await seedHome(knex, context);
  const main = (await kit.onboarding.welcome(as("anna"))).chat.directBotId;

  const answers = await Promise.all([kit.chats.direct(main, as("ben")), kit.chats.direct(main, as("ben")), kit.chats.direct(main, as("ben"))]);
  assert.deepEqual([...new Set(answers.map((answer) => answer.chat.id))].length, 1, "every page opens the one chat");
  assert.equal((await knex("conversations").where({ workspace_id: homeId, direct_bot_id: main, direct_user_id: ben })).length, 1);
});
