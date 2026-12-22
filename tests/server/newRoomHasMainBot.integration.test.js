import assert from "node:assert/strict";
import test, { after } from "node:test";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// Mercbot in every new room (the plan's item 13, G-8): Amazing!'s New room asks for the home's main bot with the room
// (`withMainBot`), and the room is made with it seated, besides the bots the person picked, once; Classic's New room
// doesn't ask, and its room has only the bots picked. A main bot that's archived isn't brought in.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const botsOf = (chat) => chat.bots.map((bot) => String(bot.botId)).sort();

test("a room made asking for the main bot has it seated, once, beside the bots picked", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { as, bot } = await seedHome(knex, context);
  const main = String((await kit.onboarding.welcome(as("anna"))).chat.directBotId);
  const ada = await bot("Ada");

  const { chat: open } = await kit.chats.create({ title: "Launch party", withMainBot: true }, as("ben"));
  assert.deepEqual(botsOf(open), [main], "an open room with nobody picked has Mercbot");

  const { chat: secret } = await kit.chats.create({ kind: "private", title: "Surprise", bots: [ada, main], withMainBot: true }, as("ben"));
  assert.deepEqual({ kind: secret.kind, bots: botsOf(secret) }, { kind: "private", bots: [ada, main].sort() }, "a private room too, Mercbot once");
});

test("a room made without asking has only the bots picked, and an archived main bot is never brought in", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as, bot } = await seedHome(knex, context);
  const main = String((await kit.onboarding.welcome(as("anna"))).chat.directBotId);
  const ada = await bot("Ada");

  const { chat: classic } = await kit.chats.create({ title: "Garden", bots: [ada] }, as("anna"));
  assert.deepEqual(botsOf(classic), [ada], "Classic's New room is as it was");

  await knex("bots").where({ workspace_id: homeId, id: main }).update({ archived_at: new Date() });
  const { chat: later } = await kit.chats.create({ title: "Later", withMainBot: true }, as("anna"));
  assert.deepEqual(botsOf(later), [], "an archived main bot stays away");
});
