import { createTool } from "@jskit-ai/agent/server";
import { z } from "zod";
import { listInWords } from "@local/account/list-in-words";
import { escape, mentionMarkers, withMentions } from "./mentions.js";
import { isDirect } from "./records/chatRepository.js";
import { BOT_WINDOW } from "./records/seatWindows.js";

// Rooms a bot starts (D-122): start_room proposes one, with its name, Private or Public, the home's bots and people in
// it and a first message (a brief), always on a card for the person the bot works for. Only their yes makes it, as
// them, through the same create as New room's (chatMembers.js), so the brief, which may carry this chat's words,
// leaves the chat only once they've seen it on the card. The brief is for one bot of the room, which answers it there
// by itself once the room is made: the Builder when it's among them (a database or an app), else the first other bot
// the card names. The brief @-mentions it, and the bot that wrote it doesn't answer its own brief.
// invite_bot (O22) brings one of the home's bots into the bot's own chat, on a card for the same person: their yes adds it
// as them, through Invite's own add (chatInvites.js), so whether they may add bots there decides.

/** The most a brief may be: a message's length (botRows.js messageBody). */
const BRIEF_LIMIT = 8000;
// The most bots and people a card names besides the bot and the person.
const NAMED_LIMIT = 20;

const sameName = (name) => String(name ?? "").trim().toLowerCase();
/** Who a card names besides the person it's for, the proposing bot always among them: "you, Whiskers and Mercbot". */
const withWhom = (people, bots) => listInWords(["you", ...people.slice(1).map((person) => person.name), ...bots.map((bot) => bot.name)]);
// What a refusal of a member says, when its own words name no one.
const GONE = Object.freeze({
  bots_person_not_found: "Someone on the card isn't in this home any more.",
  bots_bot_not_found: "A bot on the card isn't in this home any more."
});

/**
 * The bot a brief is for: the home's Builder when the card names it, else the first bot it names other than the
 * proposer; null for a room with no other bot.
 * @param {Array<{ id: string, name: string }>} bots the card's bots, the proposer first
 * @param {string | null} builderId
 */
export function briefFor(bots, builderId) {
  const others = bots.slice(1);
  return others.find((bot) => bot.id === String(builderId)) || others[0] || null;
}

/** The brief, @-mentioning the bot it's for: "Mercbot, …" becomes "@Mercbot, …", and one that never names it starts so. */
function addressed(brief, to) {
  if (!to || new RegExp(`@${escape(to.name)}(?![\\p{L}\\p{N}_])`, "u").test(brief)) return brief;
  if (new RegExp(`^${escape(to.name)}(?![\\p{L}\\p{N}_])`, "u").test(brief)) return `@${brief}`;
  return `@${to.name} ${brief}`;
}

/**
 * The bots and people a card names, from what the model gave: the home's bots by name (none archived) and its active
 * members by name, the proposing bot and the person always among them. An error the model sees for a name that isn't
 * one of them.
 * @param {object} shared
 * @param {import("./types.js").BotRecords} shared.records
 * @param {object} shared.seat the proposing bot in its chat, for its person
 * @param {object} shared.call the model's reader
 * @param {{ bots: string[], people: string[] }} named
 */
async function membersNamed({ records, seat, call }, named) {
  const homeBots = await records.directory.listHomeBots(call);
  const bots = [{ id: String(seat.id), name: seat.name }];
  for (const name of named.bots) {
    const found = homeBots.find((bot) => sameName(bot.name) === sameName(name));
    if (!found) return { error: `There's no bot called "${name}" in this home. The home's bots are in the Current state note.` };
    if (found.archived) return { error: `${found.name} is archived, so it can't be in a new room.` };
    if (!bots.some((bot) => bot.id === found.id)) bots.push({ id: found.id, name: found.name });
  }
  const memberIds = named.people.length ? (await records.chats.everyoneIn(call)).map(String) : [];
  const names = await records.chats.names([String(seat.user_id), ...memberIds], call);
  const people = [{ id: String(seat.user_id), name: names.get(String(seat.user_id)) || "You" }];
  for (const name of named.people) {
    const matches = memberIds.filter((id) => sameName(names.get(id)) === sameName(name));
    if (!matches.length) return { error: `Nobody called "${name}" is in this home: a room has only the home's people.` };
    if (matches.length > 1) return { error: `More than one person in this home is called "${name}". Ask the person which one they mean.` };
    if (!people.some((person) => person.id === matches[0])) people.push({ id: matches[0], name: names.get(matches[0]) });
  }
  return { bots, people };
}

// Each tool's input, made once as the module loads: every turn offers the same schema, which the agent converts once.
const START_ROOM_INPUT = z.object({
  title: z.string().min(1).max(80).describe("The room's name, short: \"Cats database\""),
  kind: z.enum(["private", "public"]).default("private").describe("private: only its people can open it (the default); public: everyone in the home can"),
  bots: z.array(z.string().min(1).max(80)).max(NAMED_LIMIT).default([]).describe("The other bots of this home in it, by name (the Builder for a database or an app)"),
  people: z.array(z.string().min(1).max(120)).max(NAMED_LIMIT).default([]).describe("Other people of this home in it, by name; leave out for just the person"),
  brief: z.string().min(1).max(BRIEF_LIMIT).describe("The room's first message, from you: what the person wants, written from this conversation, for the others to work from")
});
const INVITE_BOT_INPUT = z.object({
  bot: z.string().min(1).max(80).describe("The home's bot to bring into this chat, by name")
});
// What a bot brought in will read of the chat, as the card says it (seatWindows.js startsFor).
const READS = Object.freeze({
  "hand-off": "It will read the chat from when it first worked on it here.",
  window: `It will read the last ${BOT_WINDOW} messages.`,
  whole: "It will read the whole chat."
});
// Where invite_bot is refused before any bot is named: no other bot joins these chats.
const NO_ROOM_FOR = "Offer start_room for a room with that bot instead.";

/**
 * start_room, in the person's own turn: a card for them proposing a room.
 * @param {object} shared
 * @param {import("./types.js").BotRecords} shared.records
 * @param {object} shared.seat the bot in its chat, for the person it works for
 * @param {object} shared.call the model's reader
 * @param {(actionId: string, input: object) => Promise<object>} shared.attempt the turn's way to an action (botTools.js),
 *   which parks start_room on its card
 * @param {string | null} [shared.builderId] the home's Builder, whom a brief is for when the card names it
 */
export function buildRoomTools({ records, seat, call, attempt, builderId = null }) {
  async function startRoom({ title, kind = "private", bots = [], people = [], brief }) {
    const name = String(title).trim();
    const words = String(brief).trim();
    if (!name) return { error: "Give the room a name." };
    if (!words) return { error: "Write the brief: what the room is for, from this conversation." };
    const members = await membersNamed({ records, seat, call }, { bots, people });
    if (members.error) return members;
    const to = briefFor(members.bots, builderId);
    return attempt("start_room", {
      title: name,
      kind,
      bots: members.bots,
      people: members.people,
      brief: addressed(words, to),
      ...(to ? { to: to.id } : {})
    });
  }
  /**
   * invite_bot: a card for the person proposing one of the home's bots joins this chat. Refused, in its answer, in the
   * everyone chat, a one-to-one chat, for the bot itself, an archived bot and one already here. The card says what the
   * bot will read, as adding it works it out (seatWindows.js startsFor): from its first hand-off's card when that's
   * earlier than its window, its last messages, or the whole of a short chat.
   */
  async function inviteBot({ bot }) {
    if (seat.chat.everyone) return { error: `This is the home's everyone chat: no bot is brought into it. ${NO_ROOM_FOR}` };
    if (isDirect(seat.chat)) return { error: `This is a one-to-one chat: no other bot is brought into it. ${NO_ROOM_FOR}` };
    const found = (await records.directory.listHomeBots(call)).find((homeBot) => sameName(homeBot.name) === sameName(bot));
    if (!found) return { error: `There's no bot called "${bot}" in this home. The home's bots are in the Current state note.` };
    if (String(found.id) === String(seat.id)) return { error: "That's you: you're already in this chat." };
    if (found.archived) return { error: `${found.name} is archived, so it can't be brought into this chat.` };
    const [here, starts] = await Promise.all([
      records.chats.bots(String(seat.chat_id), call),
      records.chats.startsFor(String(seat.chat_id), [String(found.id)], call)
    ]);
    if (here.some((entry) => String(entry.bot_id) === String(found.id))) {
      return { error: `${found.name} is already in this chat: mention it (@${found.name}) and it answers here.` };
    }
    // What it would read once added, as the add itself works it out: from its first hand-off, its window, or the whole chat.
    const { readsFrom, firstHandOff } = starts.get(String(found.id));
    const reads = firstHandOff ? "hand-off" : readsFrom == null ? "whole" : "window";
    return attempt("invite_bot", { bot: { id: String(found.id), name: found.name }, reads });
  }
  return {
    startRoom: createTool(Object.freeze({
      id: "start_room",
      description:
        "Start a new room with the person, you and others of this home, for a job that needs them: above all to bring in the home's Builder when they want a database, a table or an app. " +
        "It shows the person a card with the room's name, Private or Public, who is in it and your brief, and nothing happens unless they say yes; then the room is made with exactly them, and your brief is its first message. " +
        "You and the person are always in it.",
      inputSchema: START_ROOM_INPUT,
      execute: (input) => startRoom(input)
    })),
    // Only a bot seated in its chat brings another in; a bot working a request from it isn't there (chatSeats.js seatIn).
    ...(seat.chat_bot_id ? {
      inviteBot: createTool(Object.freeze({
        id: "invite_bot",
        description:
          "Bring another bot of this home into this chat, so it reads the chat and answers here itself. " +
          "It shows the person a card, and nothing happens unless they say yes; then the bot is added as them. " +
          "Not for this home's everyone chat or a one-to-one chat: offer start_room for a room with that bot instead. " +
          "An app's chat, a person's own chat with you inside an app, isn't one: another bot can be brought into it.",
        inputSchema: INVITE_BOT_INPUT,
        execute: (input) => inviteBot(input)
      }))
    } : {})
  };
}

/**
 * start_room (D-122): an action that always asks, on a card for the person the bot works for. Their yes makes the room
 * as them, with exactly the card's bots and people (the bot and the person among them) and the bot's brief as its first
 * message after the start line, its "@Name" for the room's bots kept as their mentions; the card then opens it, and the
 * bot the brief is for (`to`) answers it there by itself, once (botReplies.js answerBrief). A bot archived, or a person
 * who left the home, since the card was made is said, and nothing is made.
 */
export const ROOM_ACTIONS = Object.freeze({
  start_room: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ title }) => `start the room "${title}"`,
    question: ({ title, kind, bots, people }) =>
      `Start the ${kind === "public" ? "public" : "private"} room "${title}" with ${withWhom(people, bots)}?`,
    async run({ chats, call, userId, botId, answerBrief }, { title, kind, bots, people, brief, to = null }) {
      const proposer = bots.find((bot) => bot.id === String(botId));
      const said = withMentions({ text: mentionMarkers(String(brief).slice(0, BRIEF_LIMIT), bots) }, bots);
      try {
        const { chat } = await chats.create({
          kind,
          title,
          people: [...new Set([String(userId), ...people.map((person) => person.id)])],
          bots: [...new Set([String(botId), ...bots.map((bot) => bot.id)])]
        }, call, { opening: { botId: String(botId), botName: proposer?.name || "", text: said.text, mentions: said.mentions } });
        const answerer = bots.find((bot) => bot.id === String(to) && bot.id !== String(botId));
        if (answerer) answerBrief(String(chat.id), { botId: answerer.id, by: String(botId), userId: String(userId) }, call);
        return {
          kind: "event",
          role: "bot",
          body: {
            text: "Started the room",
            name: chat.title,
            detail: `Started the ${kind} room "${chat.title}" with ${withWhom(people, bots)}; your brief is its first message there. The person opens it from the card.`
          },
          card: { chatId: String(chat.id) }
        };
      } catch (error) {
        // A refusal says why (a bot archived or a person gone since the card); anything else is the card's.
        if (!(error?.statusCode < 500)) throw error;
        return { kind: "event", role: "system", body: { text: "The room wasn't started", detail: `${GONE[error.code] || error.message} The room wasn't started.` } };
      }
    }
  },
  /**
   * invite_bot (O22): an action that always asks, on a card for the person the bot works for. Their yes adds the bot to
   * the card's chat as them, through Invite's add (chatMembers.js addMembers), which refuses whoever may not add bots
   * there (requireMayInviteBots), a bot archived since the card, and the like: the card then says why, and nothing is
   * added. A bot that worked on hand-offs from the chat reads it from its first one's card (chatInvites.js).
   */
  invite_bot: {
    alwaysAsks: true,
    reversible: () => true,
    describe: ({ bot }) => `bring ${bot.name} into this chat`,
    question: ({ bot, reads }) => `Bring ${bot.name} into this chat? ${READS[reads]}`,
    async run({ chats, call, chatId }, { bot }) {
      try {
        await chats.addMembers(String(chatId), { bots: [String(bot.id)] }, call);
        return {
          kind: "event",
          role: "bot",
          body: { text: "Brought in", name: bot.name, detail: `${bot.name} is in this chat now: mention it (@${bot.name}) and it answers here.` }
        };
      } catch (error) {
        // A refusal says why (the person may not add bots here, the bot was archived since the card); anything else is the card's.
        if (!(error?.statusCode < 500)) throw error;
        return { kind: "event", role: "system", body: { text: `${bot.name} wasn't brought in`, detail: `${error.message} ${bot.name} wasn't brought into this chat.` } };
      }
    }
  }
});
