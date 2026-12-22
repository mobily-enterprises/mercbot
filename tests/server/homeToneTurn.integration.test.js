import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { GETTING_TO_KNOW } from "../../packages/bots/src/server/gettingToKnow.js";
import { botsOf, homeOfPeople, startBotsService } from "../support/botDoubles.mjs";
import { memberOptions, startBotParts } from "../support/botRecords.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The home's tone set by Mercbot in a person's own turn, through the bots service as a server wires it: manage's
// set_home_tone, and the welcome chat's own set_home_tone (gettingToKnow.js), act as the person who asked, with their
// role's say over the home, never with the turn's model reader, which holds no role's permissions. An owner's request
// sets the tone and answers what it was (the Undo); anyone else is refused in Settings' words and nothing changes. A
// stand-in for the model; no provider. The file's tests share one home: Anna its owner and Ben a member, with Mercbot
// (its main bot, which they ask, in a room of the two).

let calls = [];
const answers = [];
const cleanups = [];
let world = null;

before(async () => {
  const cleanup = { after: (work) => cleanups.push(work) };
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const parts = await startBotParts(knex, cleanup);
  const bots = startBotsService(cleanup, {
    knex,
    ...parts,
    reply: async (_bot, _history, tools) => {
      for (const [tool, input] of calls) answers.push(await tools[tool].execute(input));
      calls = [];
      return { text: "OK.", transcript: [] };
    }
  });
  const kit = { knex, cleanup };
  const { homeId, people: [anna, ben] } = await homeOfPeople(kit, ["Anna", "Ben"]);
  const [mercbot] = await botsOf(kit, homeId, anna, ["Mercbot"]);
  await knex("bots").where({ id: mercbot }).update({ is_main: true });
  const { id: roomId, chatBotIds } = await seedChat(knex, { homeId, kind: "private", title: "Crew", people: [anna, ben], bots: [mercbot], madeBy: anna });
  await knex("conversations").where({ id: roomId }).update({ lead_chat_bot_id: chatBotIds.get(String(mercbot)) });
  world = { knex, bots, homeId, anna, ben, mercbot, roomId };
});
after(async () => {
  while (cleanups.length) await cleanups.pop()();
});

const as = (person) => memberOptions({ userId: person, homeId: world.homeId });
/** `person` asks Mercbot in `chatId`, whose turn calls `tool` with `input`: what the tool answered. */
async function ask(person, tool, input, chatId = world.roomId) {
  const { bots, mercbot } = world;
  calls = [[tool, input]];
  const sent = await bots.chat.sendMessage(chatId, { text: `<@bot:${mercbot}> please` }, as(person));
  await bots.chat.reply(chatId, { afterMessageId: sent.messages.at(-1).id }, undefined, as(person));
  await bots.drain();
  return answers.at(-1);
}
/** The home's tone as its row holds it: none until an owner chooses one. */
const storedTone = async () => (await world.knex("home_tones").where({ workspace_id: world.homeId }).first())?.tone ?? null;

test("an owner's set_home_tone sets the home's tone and answers what it was, which puts it back", async () => {
  const answer = await ask(world.anna, "manage", { action: "set_home_tone", tone: "playful" });
  assert.deepEqual(answer, {
    status: "The home's tone is Slightly playful now (it was Neutral). To put it back, call manage with set_home_tone and neutral.",
    previous: "neutral"
  });
  assert.equal(await storedTone(), "playful");
  // Its Undo, as the model is told to: set_home_tone with what it was.
  const back = await ask(world.anna, "manage", { action: "set_home_tone", tone: answer.previous });
  assert.equal(back.previous, "playful");
  assert.equal(await storedTone(), "neutral");
});

test("a member's set_home_tone is refused in Settings' words and changes nothing", async () => {
  const was = await storedTone();
  assert.deepEqual(await ask(world.ben, "manage", { action: "set_home_tone", tone: "serious" }), {
    error: "Only the home's owners can change its tone, in Settings → General. Say so: it wasn't changed."
  });
  assert.equal(await storedTone(), was);
});

test("the welcome chat's own set_home_tone sets the home's tone for its owner", async () => {
  const { knex, homeId, anna, mercbot } = world;
  const { id: welcome, chatBotIds } = await seedChat(knex, { homeId, kind: "private", title: "Welcome", people: [anna], bots: [mercbot], madeBy: anna, onboardingStep: GETTING_TO_KNOW });
  await knex("conversations").where({ id: welcome }).update({ lead_chat_bot_id: chatBotIds.get(String(mercbot)) });
  assert.deepEqual(await ask(anna, "homeTone", { tone: "serious" }, welcome), { status: "The home's tone is serious now." });
  assert.equal(await storedTone(), "serious");
});
