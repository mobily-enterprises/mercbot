import assert from "node:assert/strict";
import test, { after } from "node:test";
import { createBotChat } from "../../packages/bots/src/server/botChat.js";
import { DEFAULT_BOT_NAME, DESCRIBE, NO_BOTS, SHOW_TEAMS, firstNameOf } from "../../packages/bots/src/server/onboarding.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { startChatTurns } from "../support/botDoubles.mjs";
import { seedChat } from "../support/chatFixtures.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { seedHome, startSurfaces } from "../support/surfaceKit.mjs";

// The welcome chat (D-112, plan 5.2): a person's first visit makes their direct chat with the home's main bot, and a new
// home's main bot and everyone chat with it (D-294), once; its script names the bot and asks what the home is for (Add
// bots, D-109), moving on when the person types instead; and a bot's first chat with a person greets them, with its
// template's greeting when it has one.

const knex = await connectTestDatabase();
after(() => knex.destroy());

const stepOf = async (chatId) => (await knex("conversations").where({ id: chatId }).first()).onboarding_step;
const kindsIn = async (chatId) => (await knex("messages").where({ conversation_id: chatId }).orderBy("id")).map((row) => row.kind);
/** The chat's latest card, as a turn answering it has it (records.messages). */
const cardIn = (kit, chatId, options) => kit.records.messages.latestOfKind(chatId, "choice", options);
/** A card answered as a turn does (chatTurns.js answerChoice): its chosen set, then the script's hook, in one transaction. */
async function answer(kit, chatId, picks, options) {
  return kit.records.chats.withTransaction(options, async (txOptions) => {
    const chat = await kit.records.chats.lock(chatId, txOptions);
    const card = await cardIn(kit, chatId, txOptions);
    await kit.records.messages.setBody(card.id, { ...card.body, chosen: picks[0] }, txOptions);
    return kit.onboarding.choiceAnswered(chat, card, picks, txOptions);
  });
}

test("a first visit makes the home's main bot, the person's welcome chat and the home's everyone chat once, however many visits at once, and no other chat", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, ben, as } = await seedHome(knex, context);

  const [first, second] = await Promise.all([kit.onboarding.welcome(as("anna")), kit.onboarding.welcome(as("anna"))]);
  assert.equal(first.chat.id, second.chat.id, "two first visits at once make one chat");
  const bots = await knex("bots").where({ workspace_id: homeId });
  assert.equal(bots.length, 1, "and one main bot");
  const [main] = bots;
  assert.deepEqual(
    { name: main.name, isMain: main.is_main, madeBy: String(main.made_by), template: main.library_template },
    { name: "Mercbot", isMain: true, madeBy: anna, template: "general" }
  );
  assert.equal(first.chat.kind, "private", "a welcome chat is the person's chat with the main bot: Private, theirs alone");
  assert.equal(first.chat.directBotId, String(main.id));
  assert.deepEqual(first.chat.people.map((person) => person.userId), [anna], "Anna's own, with no one else");
  assert.equal(first.chat.onboardingStep, "start");
  assert.deepEqual(await kindsIn(first.chat.id), ["timestamp"], "it opens with one timestamp");
  const chats = await knex("conversations").where({ workspace_id: homeId }).orderBy("everyone");
  assert.deepEqual(chats.map((row) => [row.everyone, row.everyone ? null : String(row.id)]), [[false, first.chat.id], [true, null]],
    "the home's two chats: the welcome chat and its everyone chat (D-294)");

  const again = await kit.onboarding.welcome(as("anna"));
  assert.equal(again.chat.id, first.chat.id, "it's the person's one welcome chat");
  assert.deepEqual(await kindsIn(first.chat.id), ["timestamp"], "and a later visit writes nothing");
  const created = kit.calls.told.filter((notice) => notice.event.type === "bot");
  assert.equal(created.length, 1, "the home hears of its new bot once");
  assert.deepEqual({ ...created[0].event, keys: created[0].keys.sort() }, { type: "bot", botId: String(main.id), change: "created", keys: [anna, ben].sort() });
});

// Every home has its everyone chat, its default room (D-294): its first welcome makes it, whoever opens the home first and
// whatever they answer after, named after the home, with everyone in it and the main bot.
test("a home's first visit makes its everyone chat, named after the home, with everyone in it and the main bot", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, ben, as } = await seedHome(knex, context, { name: "Rossi family" });
  const { chat } = await kit.onboarding.welcome(as("anna"));

  const everyone = await knex("conversations").where({ workspace_id: homeId, everyone: true });
  assert.equal(everyone.length, 1);
  assert.deepEqual(
    { kind: everyone[0].kind, title: everyone[0].title, madeBy: String(everyone[0].made_by), onboardingStep: everyone[0].onboarding_step },
    { kind: "public", title: "Rossi family", madeBy: anna, onboardingStep: null }
  );
  const members = (await knex("chat_people").where({ conversation_id: everyone[0].id })).map((row) => String(row.user_id)).sort();
  assert.deepEqual(members, [anna, ben].sort(), "with everyone in the home");
  const bots = (await knex("chat_bots").where({ conversation_id: everyone[0].id })).map((row) => [String(row.bot_id), row.position]);
  assert.deepEqual(bots, [[chat.directBotId, 0]], "and the main bot");
  const told = kit.calls.told.filter((notice) => notice.event.type === "chat");
  assert.deepEqual(told.map((notice) => [notice.event, notice.keys.sort()]), [
    [{ type: "chat", chatId: String(everyone[0].id), change: "created", homeId }, [anna, ben].sort()]
  ], "everyone in the home hears of it once");
});

test("a later visit to a home that has its everyone chat makes no other", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  await kit.onboarding.welcome(as("anna"));
  const [made] = await knex("conversations").where({ workspace_id: homeId, everyone: true });
  await kit.onboarding.welcome(as("ben"));
  await kit.onboarding.welcome(as("anna"));
  assert.deepEqual((await knex("conversations").where({ workspace_id: homeId, everyone: true })).map((row) => row.id), [made.id]);
  assert.equal(kit.calls.told.filter((notice) => notice.event.type === "chat").length, 1, "and tells of none");
});

test("someone new in a home that has its main bot is greeted by it in a welcome chat of their own", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, ben, as } = await seedHome(knex, context);
  const annas = await kit.onboarding.welcome(as("anna"));

  const bens = await kit.onboarding.welcome(as("ben"));
  assert.notEqual(bens.chat.id, annas.chat.id);
  assert.equal(bens.chat.directBotId, annas.chat.directBotId, "with the home's main bot");
  assert.deepEqual(bens.chat.people.map((person) => person.userId), [ben]);
  assert.equal(bens.chat.onboardingStep, "intro-greet", "the bot greets him, and isn't named again");
  assert.equal((await knex("bots").where({ workspace_id: homeId })).length, 1, "no other bot is made");

  // With no AI (a paused home's way), the greeting and first question are the script's own.
  const greeted = await kit.onboarding.advance(bens.chat.id, "intro-greet", { displayName: "ben rossi" }, as("ben"));
  assert.equal(greeted.messages[0].body.text, "Hi Ben, I'm Mercbot. Happy to get started whenever you are.");
  assert.equal(greeted.messages[0].authorBotId, annas.chat.directBotId, "the bot's own message");
  assert.equal(greeted.chat.onboardingStep, "intro-ask");
  const asked = await kit.onboarding.advance(bens.chat.id, "intro-ask", {}, as("ben"));
  assert.equal(asked.messages[0].body.purpose, "first-task");
  assert.equal(asked.chat.onboardingStep, null);
});

// A home's main bot is also made with its first need of a Builder (D-169), the same way: the person it was made for still
// starts its setup in their welcome chat, and someone else is greeted as a newcomer.
test("a main bot made for a Builder before anyone opened the home still starts its setup for whom it was made", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, anna, as } = await seedHome(knex, context);
  const made = await kit.records.directory.ensureMainBot(as("anna"));
  const [main] = await knex("bots").where({ workspace_id: homeId });
  assert.deepEqual([made.id, made.made, main.name, main.is_main, String(main.made_by), main.library_template], [String(main.id), true, "Mercbot", true, anna, "general"]);
  assert.equal((await kit.records.directory.ensureMainBot(as("ben"))).made, false, "made once");
  const annas = await kit.onboarding.welcome(as("anna"));
  assert.deepEqual([annas.chat.directBotId, annas.chat.onboardingStep], [String(main.id), "start"]);
  assert.equal((await kit.onboarding.welcome(as("ben"))).chat.onboardingStep, "intro-greet");
  assert.equal((await knex("bots").where({ workspace_id: homeId })).length, 1);
});

// The main bot looks like Mercbot's logo (D-44): Mercbot's own cloud in its orange.
test("a home's main bot is made as Mercbot's own cloud in its orange", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  await kit.onboarding.welcome(as("anna"));
  const [main] = await knex("bots").where({ workspace_id: homeId, is_main: true });
  assert.deepEqual([main.shape, main.color], ["mercbot", "#FD690F"]);
});

test("the script names the bot, asks what the home is for, then goes on to how the bot works", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { anna, ben, as } = await seedHome(knex, context, { name: "Rossi family" });
  const asAnna = as("anna");
  const { chat } = await kit.onboarding.welcome(asAnna);
  const anne = { displayName: "anna rossi" };

  const started = await kit.onboarding.advance(chat.id, "start", anne, asAnna);
  assert.deepEqual(started.messages.map((message) => message.kind), ["text", "choice"]);
  assert.equal(started.messages[0].body.text, "Good to have you here, Anna. From now on I'll be looking after things for you, at work and at home.");
  assert.equal(started.messages[1].body.purpose, "bot-name");
  assert.equal(started.chat.onboardingStep, "ask-name");
  assert.deepEqual((await kit.onboarding.advance(chat.id, "start", anne, asAnna)).messages, [], "a step runs once");
  assert.deepEqual((await kit.onboarding.advance(chat.id, "confirm", anne, asAnna)).messages, [], "and only when it's the chat's");

  const closed = { statusCode: 409, code: "bots_choice_closed", message: "That choice isn't open any more." };
  await assert.rejects(kit.onboarding.chooseName(chat.id, "Nobody", asAnna), closed, "a name the card doesn't offer");
  const name = started.messages[1].body.options[0];
  const chosen = await kit.onboarding.chooseName(chat.id, name, asAnna);
  assert.equal(chosen.messages[0].body.chosen, name);
  assert.equal(chosen.chat.onboardingStep, "confirm");
  await assert.rejects(kit.onboarding.chooseName(chat.id, name, asAnna), closed, "a name is chosen once");
  assert.equal((await kit.onboarding.advance(chat.id, "confirm", anne, asAnna)).chat.onboardingStep, "rename");

  const renamed = await kit.onboarding.advance(chat.id, "rename", anne, asAnna);
  assert.equal(renamed.messages[0].body.text, `Renamed to ${name}`);
  assert.equal((await knex("bots").where({ id: chat.directBotId }).first()).name, name, "renamed for everyone in the home");
  const changed = kit.calls.told.filter((notice) => notice.event.type === "bot" && notice.event.change === "changed");
  assert.deepEqual(changed.map((notice) => ({ ...notice.event, keys: [...notice.keys].sort() })),
    [{ type: "bot", botId: chat.directBotId, change: "changed", keys: [anna, ben].sort() }], "the home hears of it once");
  const homeFor = renamed.messages[1].body;
  assert.equal(homeFor.purpose, "home-for", "a home with no bot but its main one is asked what it's for");
  assert.deepEqual(homeFor.options, [DESCRIBE, SHOW_TEAMS, NO_BOTS]);
  assert.equal(renamed.chat.onboardingStep, "home-for");

  assert.deepEqual(await answer(kit, chat.id, [DESCRIBE], asAnna), { addBots: "describe" }, "the page opens Add bots on Describe");
  assert.equal(await stepOf(chat.id), "about", "and the script goes on, asking nothing about the home's people");
  assert.equal((await kit.onboarding.advance(chat.id, "about", anne, asAnna)).chat.onboardingStep, "connect");
});

// A person who has met Mercbot in another home (their welcome chat there is past its naming) isn't taken through the
// whole script again in a new one (D-238): the home's main bot greets them by the home's name, then asks only what is
// this home's own (what it's for), and says nothing more.
test("a person who has met Mercbot in another home gets a short welcome in a new one: the home's name and its own questions only", async (context) => {
  const kit = await startSurfaces(knex, context);
  const before = await seedHome(knex, context, { name: "Rossi family" });
  const met = await kit.onboarding.welcome(before.as("anna"));
  await knex("conversations").where({ id: met.chat.id }).update({ onboarding_step: null });
  const { as } = await seedHome(knex, context, { name: "Allotment club" });
  const asAnna = as("anna");
  const { chat } = await kit.onboarding.welcome(asAnna);
  const anne = { displayName: "anna rossi" };

  const started = await kit.onboarding.advance(chat.id, "start", anne, asAnna);
  assert.deepEqual(started.messages.map((message) => [message.kind, message.body.text ?? message.body.purpose]), [
    ["text", `Welcome to Allotment club, Anna. I'm ${DEFAULT_BOT_NAME}, this home's main bot: rename me on my card whenever you like.`],
    ["choice", "home-for"]
  ], "no naming card");
  assert.equal(started.chat.onboardingStep, "home-for");
  assert.equal((await knex("bots").where({ id: chat.directBotId }).first()).name, DEFAULT_BOT_NAME);

  // Its questions answered (or typed over), the script ends: no "how I work" and no Gmail card again.
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "about" });
  const about = await kit.onboarding.advance(chat.id, "about", anne, asAnna);
  assert.deepEqual([about.messages, about.chat.onboardingStep], [[], null]);
});

// Having had a welcome chat in another home is enough (D-241): someone who met Mercbot there but never answered its
// naming card isn't taken through the whole script again either.
test("a person whose welcome chat in another home stopped at its naming card gets the short welcome in a new one", async (context) => {
  const kit = await startSurfaces(knex, context);
  const before = await seedHome(knex, context, { name: "Rossi family" });
  const met = await kit.onboarding.welcome(before.as("anna"));
  await kit.onboarding.advance(met.chat.id, "start", { displayName: "anna rossi" }, before.as("anna"));
  assert.equal(await stepOf(met.chat.id), "ask-name", "greeted there, the naming card never answered");
  const { as } = await seedHome(knex, context, { name: "Allotment club" });
  const { chat } = await kit.onboarding.welcome(as("anna"));
  const started = await kit.onboarding.advance(chat.id, "start", { displayName: "anna rossi" }, as("anna"));
  assert.deepEqual(started.messages.map((message) => [message.kind, message.body.text ?? message.body.purpose]), [
    ["text", `Welcome to Allotment club, Anna. I'm ${DEFAULT_BOT_NAME}, this home's main bot: rename me on my card whenever you like.`],
    ["choice", "home-for"]
  ]);
});

// Someone who writes in a new welcome chat before its greeting arrives (asking the Builder for an app at once) gets the
// greeting first, above their message, so the bot's answer never comes before its hello; the script's cards would
// arrive after the answer and stay open, so it ends there (D-238).
test("a person who writes before the welcome begins gets its greeting first, above their message, and no cards after", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { anna, as } = await seedHome(knex, context);
  const asAnna = as("anna");
  // Her first name as the chat has it (the test database's user's own name).
  const firstName = firstNameOf((await knex("users").where({ id: anna }).first()).display_name);
  const { chat } = await kit.onboarding.welcome(asAnna);
  const botChat = createBotChat({
    records: kit.records,
    chats: kit.chats,
    onboarding: kit.onboarding,
    goals: { resume: async () => {} },
    seats: { tell: async () => {} },
    roomsMemory: { noticedLater: () => {} }
  });
  await botChat.sendMessage(chat.id, { text: "Make me an app to track when I water my plants" }, asAnna);
  const rows = await knex("messages").where({ conversation_id: chat.id }).orderBy("id");
  assert.deepEqual(rows.map((row) => [row.kind, row.role, row.body.text ?? null]), [
    ["timestamp", "system", null],
    ["text", "bot", `Good to have you here, ${firstName}. From now on I'll be looking after things for you, at work and at home.`],
    ["text", "user", "Make me an app to track when I water my plants"]
  ]);
  assert.equal(await stepOf(chat.id), null);
  assert.deepEqual((await kit.onboarding.advance(chat.id, "start", { displayName: "Anna" }, asAnna)).messages, [], "the page's own step adds nothing");
});

// What the home is for is asked only while it has no bot but its main one, whoever renames it: each is a test of its own.
test("a member renaming the main bot of a home that has another bot gets no card after it", async (context) => {
  const kit = await startSurfaces(knex, context);
  // Ben, a member, is the first to visit a home that has Chef: no bots are offered.
  const bens = await seedHome(knex, context);
  await bens.bot("Chef");
  const { chat } = await kit.onboarding.welcome(bens.as("ben"));
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "rename" });
  await knex("messages").insert({ workspace_id: bens.homeId, conversation_id: chat.id, role: "bot", author_bot_id: chat.directBotId, kind: "choice", body: { purpose: "bot-name", options: ["Juno"], chosen: "Juno" } });
  const renamed = await kit.onboarding.advance(chat.id, "rename", { displayName: "Ben" }, bens.as("ben"));
  assert.deepEqual(renamed.messages.map((message) => message.kind), ["event"], "no card for him");
  assert.equal(renamed.chat.onboardingStep, "about");
});

/** Anna, the owner of a home that has Pulse beside its main bot, past naming it Iris in her welcome chat. */
async function annaRenamedInHomeWithPulse(kit, context) {
  const annas = await seedHome(knex, context);
  await annas.bot("Pulse");
  const welcome = await kit.onboarding.welcome(annas.as("anna"));
  await knex("conversations").where({ id: welcome.chat.id }).update({ onboarding_step: "rename" });
  await knex("messages").insert({ workspace_id: annas.homeId, conversation_id: welcome.chat.id, role: "bot", author_bot_id: welcome.chat.directBotId, kind: "choice", body: { purpose: "bot-name", options: ["Iris"], chosen: "Iris" } });
  const asked = await kit.onboarding.advance(welcome.chat.id, "rename", { displayName: "Anna" }, annas.as("anna"));
  return { annas, chat: welcome.chat, asked };
}

test("an owner renaming the main bot of a home that has another bot gets no card after it either, going on to how the bot works", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { asked } = await annaRenamedInHomeWithPulse(kit, context);
  assert.deepEqual(asked.messages.map((message) => message.kind), ["event"]);
  assert.equal(asked.chat.onboardingStep, "about");
});

test("typing instead of answering moves the script on, and Not now opens nothing", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  const asAnna = as("anna");
  const { chat } = await kit.onboarding.welcome(asAnna);
  const typed = async (step) => {
    await knex("conversations").where({ id: chat.id }).update({ onboarding_step: step });
    const row = await kit.records.chats.get(chat.id, asAnna);
    assert.deepEqual(await kit.onboarding.afterMessage(row, asAnna), {});
    return stepOf(chat.id);
  };
  assert.equal(await typed("ask-name"), "about", "the bot keeps its name");
  assert.equal(await typed("home-for"), "about", "no bots are offered");
  assert.equal(await typed("await-nudge"), null, "the Gmail nudge isn't needed");
  assert.equal(await typed("connect"), "connect", "a step that waits for no answer stays");

  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "home-for" });
  await knex("messages").insert({ workspace_id: homeId, conversation_id: chat.id, role: "bot", author_bot_id: chat.directBotId, kind: "choice", body: { purpose: "home-for", options: [DESCRIBE, SHOW_TEAMS, NO_BOTS], chosen: null } });
  assert.deepEqual(await answer(kit, chat.id, [NO_BOTS], asAnna), { addBots: null });
  assert.equal(await stepOf(chat.id), "about");
});

test("Show me ready-made sets opens Add bots on its ready-made sets, and the script moves on", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, as } = await seedHome(knex, context);
  const asAnna = as("anna");
  const { chat } = await kit.onboarding.welcome(asAnna);
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "home-for" });
  await knex("messages").insert({ workspace_id: homeId, conversation_id: chat.id, role: "bot", author_bot_id: chat.directBotId, kind: "choice", body: { purpose: "home-for", options: [DESCRIBE, SHOW_TEAMS, NO_BOTS], chosen: null } });
  assert.deepEqual(await answer(kit, chat.id, [SHOW_TEAMS], asAnna), { addBots: "teams" });
  assert.equal(await stepOf(chat.id), "about");
});

/** Gmail as the catalogue has it (plugins/gmail), which the welcome's card is made from. */
const GMAIL = { id: "gmail", name: "Gmail", color: "#EA4335", icon: "email", oauth: { provider: "google", scopes: ["mail"] } };

/** Anna's welcome chat at its Gmail card, in a home whose catalogue has Gmail: the card's row. */
async function annaAtGmailCard(context) {
  const kit = await startSurfaces(knex, context, { integrations: { app: (id) => (id === "gmail" ? GMAIL : null) } });
  const { as } = await seedHome(knex, context);
  const asAnna = as("anna");
  const { chat } = await kit.onboarding.welcome(asAnna);
  await knex("conversations").where({ id: chat.id }).update({ onboarding_step: "connect" });
  await kit.onboarding.advance(chat.id, "connect", { displayName: "anna rossi" }, asAnna);
  const card = await knex("messages").where({ conversation_id: chat.id, kind: "connect" }).first();
  return { kit, asAnna, chat, card };
}

// The welcome's Gmail card is made as a bot's own connect card is (cardTools.js), so signing in from it is followed up.
test("the welcome's Gmail card waits to be connected, for the task the welcome offers", async (context) => {
  const { chat, card } = await annaAtGmailCard(context);
  assert.equal(String(card.author_bot_id), chat.directBotId);
  assert.deepEqual(card.body, {
    app: "Gmail",
    plugin: { id: "gmail", color: "#EA4335", icon: "email" },
    subtitle: "Let your bot read and draft email for you",
    footnote: "Your bot asks before anything it can't undo, as Settings → Permissions says. You can remove the account in Connect accounts at any time.",
    button: "Connect",
    status: "waiting",
    task: "look through your email for something to take off your plate"
  });
});

test("the welcome's Gmail card turns Connected once Gmail is connected from it, and the bot carries on with its task", async (context) => {
  const { kit, asAnna, chat, card } = await annaAtGmailCard(context);
  // The chat's turns and connect follow-ups, as botsService wires them, with Gmail connected as the card is pressed.
  const prompts = [];
  const { records, profiles, workspaces, account, meter, tones, systemContext } = kit;
  const server = await startChatTurns(context, {
    shared: { knex, parts: { records, profiles, workspaces, account, meter, tones, systemContext } },
    integrations: { hasConnected: async (pluginId) => pluginId === "gmail" },
    reply: async (_bot, _history, _tools, _state, prompt) => {
      prompts.push(prompt);
      return { text: "Found two invoices to pay this week.", transcript: [] };
    }
  });

  await server.turns.chat.connectFromCard(chat.id, card.id, {}, asAnna);
  await server.drain();
  assert.equal((await knex("messages").where({ id: card.id }).first()).body.status, "connected");
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /^\(Gmail is connected now: the person signed in from your card\. Finish what you said you'd do once it was: look through your email for something to take off your plate\./u);
});

test("a bot on one of the templates greets with its template's greeting the first time someone opens a chat with it", async (context) => {
  const kit = await startSurfaces(knex, context);
  const { homeId, ben, as, bot } = await seedHome(knex, context);
  const streak = await bot("Streaky", { library_template: "habit-tracker" });
  const chat = await seedChat(knex, { homeId, direct: { userId: ben, botId: streak }, onboardingStep: "intro-greet" });

  const greeted = await kit.onboarding.advance(chat.id, "intro-greet", { displayName: "Ben" }, as("ben"));
  assert.equal(greeted.messages.length, 1);
  // Its template's own words (D-203: who it is, what it does and what to say, asking nothing), as the bot it now is.
  const words = LIBRARY.get("habit-tracker").greeting.replace("{firstName}", "Ben").replace("I'm Streak.", "I'm Streaky.");
  assert.equal(greeted.messages[0].body.text, words, "its template's greeting, as the bot it now is");
  assert.equal(greeted.chat.onboardingStep, null, "what its template's bot needs it learns as it works");
});
