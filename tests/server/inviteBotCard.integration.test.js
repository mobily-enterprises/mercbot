import assert from "node:assert/strict";
import test, { after } from "node:test";
import { startChatTurnsOnce } from "../support/botDoubles.mjs";
import { askingChat, requestOf, settle } from "../support/botRequestChats.mjs";
import { seedChat, seedMessages } from "../support/chatFixtures.mjs";
import { chatKindNote } from "../../packages/bots/src/server/botAgent.js";

// Bringing a bot into the chat (O22): a bot seated in a chat offers invite_bot as a card for the person it works for,
// "Bring Mercbot into this chat?", and only their yes adds that bot, as them, through the person's own add path
// (chatInvites.js), so whether they may add bots there decides. A bot that worked on hand-offs from the chat reads it
// from its first hand-off's card. A bot already in the chat, an archived bot, the everyone chat, a one-to-one chat and
// the bot itself are refused as the tool's answer, with no card. Against the disposable test database, with scripted
// replies in place of the model (tests/support/botRequestChats.mjs).

// The connection and the bots' parts, started once for the file (startChatTurnsOnce); each test's own turns, scripted
// replies and home are made on them.
const shared = await startChatTurnsOnce();
after(() => shared.stop());

/**
 * Pat's room with Pantry, and Mercbot in the home but not in the room. `run.pantry` and `run.mercbot` are each bot's
 * turn (its tools, prompt and the bot as its turn sees it); `invite(name, chat)` has Pantry call invite_bot for `name` in `chat` (the room by
 * default), and answers what the tool said and the chat's newest card.
 */
async function inviting(context, { names = ["Pantry", "Mercbot"], ...options } = {}) {
  const run = { pantry: async () => "OK.", mercbot: async () => "OK." };
  const f = await askingChat(context, names, {
    together: true,
    shared,
    ...options,
    reply: async (current, _history, tools, _state, prompt) => {
      const turn = String(current.id) === String(f.bots.Pantry.id) ? run.pantry : run.mercbot;
      return { text: (await turn(tools, prompt, current)) || "OK.", transcript: [] };
    }
  });
  /** Pat says `text` to Pantry in `chat`, and it answers. */
  async function turnIn(chat, text) {
    const sent = await f.turns.chat.sendMessage(chat, { text: `<@bot:${f.bots.Pantry.id}> ${text}`, clientId: `i-${Date.now()}-${Math.random()}` }, f.as);
    await f.turns.chat.reply(chat, { afterMessageId: sent.messages.at(-1).id }, undefined, f.as);
    await f.drain();
  }
  const newestCard = async (chat) => (await f.knex("messages").where({ conversation_id: chat, kind: "choice" }).orderBy("id", "desc").first()) ?? null;
  async function invite(name, chat = f.chat) {
    let answer;
    run.pantry = async (tools, prompt) => {
      if (!prompt) answer = await tools.inviteBot.execute({ bot: name });
      return "Asked.";
    };
    await turnIn(chat, `bring ${name} in`);
    return { answer, card: await newestCard(chat) };
  }
  /** Pantry hands Mercbot a brief with ask_bot, without seating it, and Mercbot answers it. */
  async function handOff() {
    run.pantry = async (tools, prompt) => {
      if (!prompt) await tools.askBot.execute({ bot: f.name("Mercbot"), brief: "Plan the week's meals." });
      return prompt ? "Here's the plan." : "I've asked Mercbot.";
    };
    run.mercbot = async (tools) => {
      await tools.answerRequest.execute({ answer: "Pasta on Monday, soup on Tuesday." });
      return "Sent it back.";
    };
    await f.ask("Ask Mercbot to plan the week's meals");
    await settle(f);
    return requestOf(f);
  }
  const seatOf = (chat, botId) => f.knex("chat_bots").where({ conversation_id: chat, bot_id: botId }).first();
  return { ...f, run, turnIn, invite, handOff, newestCard, seatOf };
}

test("invite_bot is offered to a bot seated in the chat, and not to a bot working a hand-off from it", async (context) => {
  const f = await inviting(context);
  const offered = {};
  f.run.pantry = async (tools, prompt) => {
    offered.pantry = Boolean(tools.inviteBot);
    if (!prompt) await tools.askBot.execute({ bot: f.name("Mercbot"), brief: "Plan the week's meals." });
    return "OK.";
  };
  f.run.mercbot = async (tools) => {
    offered.mercbot = Boolean(tools.inviteBot);
    await tools.answerRequest.execute({ answer: "Done." });
    return "Sent it back.";
  };
  await f.ask("Ask Mercbot to plan the week's meals");
  await settle(f);

  assert.deepEqual(offered, { pantry: true, mercbot: false });
  assert.equal(await f.seatOf(f.chat, f.bots.Mercbot.id), undefined, "Mercbot worked from its request seat, never seated");
});

test("the person's yes on the card seats the bot, as them, reading the chat from its first hand-off's card", async (context) => {
  const f = await inviting(context);
  const first = await f.handOff();
  await seedMessages(f.knex, { homeId: f.homeId, chatId: f.chat, rows: Array.from({ length: 35 }, (_, at) => ({ body: { text: `Note ${at}` }, userId: f.pat })) });

  const { answer, card } = await f.invite(f.name("Mercbot"));
  assert.equal(answer.status, "waiting_for_approval");
  assert.deepEqual([card.body.for.id, card.body.action.id], [f.pat, "invite_bot"]);
  assert.equal(card.body.question, `Bring ${f.name("Mercbot")} into this chat? It will read the chat from when it first worked on it here.`);
  assert.equal(await f.seatOf(f.chat, f.bots.Mercbot.id), undefined, "nothing is seated until the yes");

  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);
  const seat = await f.seatOf(f.chat, f.bots.Mercbot.id);
  assert.equal(String(seat.reads_from_message_id), String(first.message_id));
  assert.equal(String(seat.added_by), f.pat);
  const lines = await f.knex("messages").where({ conversation_id: f.chat, kind: "event" }).where("id", ">", card.id).orderBy("id").pluck("body");
  assert.deepEqual(lines.map((body) => body.text), [
    `Pat added ${f.name("Mercbot")}.`,
    `${f.name("Mercbot")} joined. It reads from its first hand-off here. Ask it to read further back.`,
    "Brought in"
  ]);
  assert.equal(lines[2].detail, `${f.name("Mercbot")} is in this chat now: mention it (@${f.name("Mercbot")}) and it answers here.`);
});

test("a card for a bot with no hand-offs from a short chat says it will read the whole chat, as it then does", async (context) => {
  const f = await inviting(context);
  const { answer, card } = await f.invite(f.name("Mercbot"));
  assert.equal(answer.status, "waiting_for_approval");
  assert.equal(card.body.question, `Bring ${f.name("Mercbot")} into this chat? It will read the whole chat.`);
  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);
  assert.equal((await f.seatOf(f.chat, f.bots.Mercbot.id)).reads_from_message_id, null, "it reads the chat from its beginning");
});

test("a card for a bot with no hand-offs from a long chat says it will read the last 30 messages", async (context) => {
  const f = await inviting(context);
  await seedMessages(f.knex, { homeId: f.homeId, chatId: f.chat, rows: Array.from({ length: 35 }, (_, at) => ({ body: { text: `Note ${at}` }, userId: f.pat })) });
  const { card } = await f.invite(f.name("Mercbot"));
  assert.equal(card.body.question, `Bring ${f.name("Mercbot")} into this chat? It will read the last 30 messages.`);
});

test("a card for a bot whose first hand-off is within the chat's last 30 messages says the last 30, as the line when it joins does", async (context) => {
  const f = await inviting(context);
  await seedMessages(f.knex, { homeId: f.homeId, chatId: f.chat, rows: Array.from({ length: 35 }, (_, at) => ({ body: { text: `Note ${at}` }, userId: f.pat })) });
  await f.handOff();
  const { card } = await f.invite(f.name("Mercbot"));
  assert.equal(card.body.question, `Bring ${f.name("Mercbot")} into this chat? It will read the last 30 messages.`);
  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);
  const line = await f.knex("messages").where({ conversation_id: f.chat, kind: "event" }).whereRaw("body->>'event' = 'bot_window'").orderBy("id", "desc").first();
  assert.equal(line.body.text, `${f.name("Mercbot")} joined. It reads the last 30 messages; ask it to read further back.`);
});

// An app's chat is a person's own chat with the app's bot (D-147), but not a one-to-one chat: asked for Mercbot there,
// Pantry offered a room instead, reading its app note's "a person's own chat with you" as the card's "not for a
// one-to-one chat". The card says an app's chat takes another bot, and the app note says to offer it.
test("in an app's chat the bot is told it may bring another bot in, and the person's yes seats it there", async (context) => {
  const f = await inviting(context, { apps: { appBots: { forTurn: async () => ({ name: "Shopping list", slug: "shopping-list", guide: "", brief: "Help with the list." }) } } });
  await f.knex("conversations").where({ id: f.chat }).update({ kind: "private", bot_app_id: "a_shopping", title: "Shopping list" });
  const read = {};
  f.run.pantry = async (tools, _prompt, bot) => {
    Object.assign(read, { description: tools.inviteBot?.description ?? "", note: chatKindNote(bot) });
    return "OK.";
  };
  await f.turnIn(f.chat, "how do I get Mercbot in here?");
  assert.match(read.description, /An app's chat, a person's own chat with you inside an app, isn't one: another bot can be brought into it\./u);
  assert.ok(read.note.includes("When they ask for another of the home's bots here, offer to bring it into this chat with invite_bot."), read.note);

  const { answer, card } = await f.invite(f.name("Mercbot"));
  assert.equal(answer.status, "waiting_for_approval");
  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);
  assert.equal(String((await f.seatOf(f.chat, f.bots.Mercbot.id)).added_by), f.pat);
});

// An app's chat takes the app's bot and at most 2 others (the owner, 9 Dec): Invite, the panel's + and the card alike,
// refused with a sentence and nothing added, however the adds come.
test("an app's chat takes at most 2 bots besides its own: a third is refused by Invite and by the card, and nothing is added", async (context) => {
  const shopping = { name: "Shopping list", slug: "shopping-list", guide: "", brief: "Help with the list." };
  const f = await inviting(context, { names: ["Pantry", "Mercbot", "Ledger", "Otto"], apps: { appBots: { forTurn: async () => shopping } } });
  await f.knex("conversations").where({ id: f.chat }).update({ kind: "private", bot_app_id: "a_shopping", title: "Shopping list" });
  await f.chats.addMembers(f.chat, { bots: [f.bots.Mercbot.id, f.bots.Ledger.id] }, f.as);
  const seated = async () => (await f.knex("chat_bots").where({ conversation_id: f.chat }).count({ count: "*" }).first()).count;
  assert.equal(Number(await seated()), 3);

  const refusal = { statusCode: 409, code: "bots_app_chat_full", message: "This app's chat already has 2 other bots besides its own: take one out before bringing in another." };
  await assert.rejects(f.chats.addMembers(f.chat, { bots: [f.bots.Otto.id] }, f.as), refusal);
  assert.equal(Number(await seated()), 3, "nothing added");

  const { card } = await f.invite(f.name("Otto"));
  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);
  const line = await f.knex("messages").where({ conversation_id: f.chat, kind: "event" }).orderBy("id", "desc").first();
  assert.equal(line.body.text, `${f.name("Otto")} wasn't brought in`);
  assert.equal(Number(await seated()), 3, "nothing added by the card either");

  // A room that isn't an app's chat takes them all.
  await f.knex("conversations").where({ id: f.chat }).update({ bot_app_id: null });
  await f.chats.addMembers(f.chat, { bots: [f.bots.Otto.id] }, f.as);
  assert.equal(Number(await seated()), 4);
});

test("a person who may not add bots to the chat gets the card's refusal, and nothing is seated", async (context) => {
  // Whether the person is one of the room's people, which requireMayInviteBots asks, says no once they've said yes.
  const refusing = { on: false };
  const f = await inviting(context, {
    records: (given) => ({
      ...given,
      chats: { ...given.chats, isPerson: async (...args) => !refusing.on && given.chats.isPerson(...args) }
    })
  });
  await f.knex("conversations").where({ id: f.chat }).update({ kind: "private" });
  const { card } = await f.invite(f.name("Mercbot"));
  refusing.on = true;
  await f.turns.chat.answerChoice(f.chat, String(card.id), ["Go ahead"], f.as);

  assert.equal(await f.seatOf(f.chat, f.bots.Mercbot.id), undefined);
  const said = await f.knex("messages").where({ conversation_id: f.chat, kind: "event" }).orderBy("id", "desc").first();
  assert.deepEqual([said.role, said.body.text, said.body.detail], [
    "system",
    `${f.name("Mercbot")} wasn't brought in`,
    `Join the chat first to add someone to it. ${f.name("Mercbot")} wasn't brought into this chat.`
  ]);
});

/** Each refusal: Pantry's invite_bot answers `error`, and no card is made and nobody seated. */
const REFUSALS = [
  {
    title: "a bot already in the chat",
    arrange: async (f) => {
      await f.knex("chat_bots").insert({ conversation_id: f.chat, workspace_id: f.homeId, bot_id: f.bots.Mercbot.id, position: 1 });
      return { chat: f.chat, name: f.name("Mercbot") };
    },
    error: (f) => `${f.name("Mercbot")} is already in this chat: mention it (@${f.name("Mercbot")}) and it answers here.`
  },
  {
    title: "an archived bot",
    arrange: async (f) => {
      await f.knex("bots").where({ id: f.bots.Mercbot.id }).update({ archived_at: new Date() });
      return { chat: f.chat, name: f.name("Mercbot") };
    },
    error: (f) => `${f.name("Mercbot")} is archived, so it can't be brought into this chat.`
  },
  {
    title: "the everyone chat",
    arrange: async (f) => {
      const { id } = await seedChat(f.knex, { homeId: f.homeId, everyone: true, title: "Everyone", people: [f.pat], bots: [f.bots.Pantry.id] });
      return { chat: id, name: f.name("Mercbot") };
    },
    error: () => "This is the home's everyone chat: no bot is brought into it. Offer start_room for a room with that bot instead."
  },
  {
    title: "a one-to-one chat",
    arrange: async (f) => {
      const { id } = await seedChat(f.knex, { homeId: f.homeId, direct: { userId: f.pat, botId: f.bots.Pantry.id } });
      return { chat: id, name: f.name("Mercbot") };
    },
    error: () => "This is a one-to-one chat: no other bot is brought into it. Offer start_room for a room with that bot instead."
  },
  {
    title: "the bot itself",
    arrange: async (f) => ({ chat: f.chat, name: f.name("Pantry") }),
    error: () => "That's you: you're already in this chat."
  }
];

for (const refusal of REFUSALS) {
  test(`invite_bot refuses ${refusal.title} in its answer, with no card`, async (context) => {
    const f = await inviting(context);
    const { chat, name } = await refusal.arrange(f);
    const before = await f.newestCard(chat);
    const seats = await f.knex("chat_bots").where({ conversation_id: chat }).count({ count: "*" }).first();
    const { answer, card } = await f.invite(name, chat);

    assert.deepEqual(answer, { error: refusal.error(f) });
    assert.equal(card?.id ?? null, before?.id ?? null, "no card");
    assert.deepEqual(await f.knex("chat_bots").where({ conversation_id: chat }).count({ count: "*" }).first(), seats, "nobody seated");
  });
}
