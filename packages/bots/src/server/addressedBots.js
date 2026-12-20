import { saysBots } from "../shared/calling.js";
import { escape, mentionsIn } from "./mentions.js";

// Who a person's message is for (R3, D-129, D-156, D-174): the bots it calls, the bot the person is carrying on a
// conversation with, and, with the chat's bots joining in, every other live bot, which decides whether to reply
// (joiningIn.js). Off, a bot awake in the chat (one that answered a person there in the last AWAKE_MS) listens as if on.

/** A bot's name as a word in a person's message (R3), in any case. */
const namedAsWord = (text, name) => new RegExp(`(?<![\\p{L}\\p{N}_])${escape(name)}(?![\\p{L}\\p{N}_])`, "iu").test(text);

/**
 * The bots a person's message is for (R3). With one person in the chat: every bot, in order, or only those @-mentioned.
 * With several: a bot named as a word, @-mentioned, replied to, or everyone (<@everyone>, or "bots" as a word in a
 * message that calls no bot, D-316); with the chat's bots joining in (`joinIn`, D-115, D-129), every other live bot
 * too, in order, marked `mayPass`: it decides whether to reply. One of those answers without deciding: `talkingWith`,
 * the bot the person is carrying on a conversation with (talkingWith below), when the message calls no bot and doesn't
 * turn to another person (names or @-mentions one, or replies to a person's message). With the chat's bots not joining
 * in, the same holds for the bots `awake` in it alone (D-174): each decides, and the one the person is carrying on with
 * answers if it's awake; every other bot answers only when called. Archived bots never speak. `bots` are
 * records.chats.bots rows.
 * @param {{ authorUserId?: string | number, body?: { text?: string, replyTo?: { id?: string, botId?: string } } } | null} message
 * @param {{ people: object[], bots: object[], joinIn?: boolean, awake?: Set<string> | null, talkingWith?: string | null }} present
 */
export function addressedBots(message, { people, bots, joinIn = false, awake = null, talkingWith = null }) {
  const live = bots.filter((bot) => !bot.archived_at);
  const text = String(message?.body?.text || "");
  if (text.includes("<@everyone>")) return live;
  const mentioned = new Set(mentionsIn(text));
  if (people.length <= 1) {
    const named = live.filter((bot) => mentioned.has(String(bot.bot_id)));
    return named.length ? named : live;
  }
  const words = text.replace(/<@[^>]+>/gu, " ");
  const repliedTo = message?.body?.replyTo?.botId ? String(message.body.replyTo.botId) : null;
  const calls = (bot) => mentioned.has(String(bot.bot_id)) || String(bot.bot_id) === repliedTo || namedAsWord(words, bot.name);
  const called = live.filter(calls);
  // A message that calls a bot is for that bot: the others stay out of it, listening or not (D-193).
  if (called.length) return called;
  if (saysBots(words)) return live;
  const listening = joinIn ? live : live.filter((bot) => awake?.has(String(bot.bot_id)));
  if (!listening.length) return called;
  // A message calling any bot, an archived one too, isn't carried on to the bot the person talks with.
  const carried = !bots.some(calls) && talkingWith && !turnsToPerson(message, people)
    ? listening.filter((bot) => String(bot.bot_id) === String(talkingWith))
    : [];
  const answering = [...called, ...carried];
  return live
    .filter((bot) => answering.includes(bot) || listening.includes(bot))
    .map((bot) => (answering.includes(bot) ? bot : { ...bot, mayPass: true }));
}

/**
 * Whether a person's message turns to another person of the chat: names one as a word (their name, or its first word:
 * "Ben" for Ben Rossi), @-mentions one, or replies to a person's message.
 * @param {{ authorUserId?: string | number, body?: { text?: string, replyTo?: { botId?: string } } } | null} message
 * @param {Array<{ user_id: string, name: string }>} people
 */
function turnsToPerson(message, people) {
  const text = String(message?.body?.text || "");
  const words = text.replace(/<@[^>]+>/gu, " ");
  const replyTo = message?.body?.replyTo;
  if (replyTo && !replyTo.botId) return true;
  const named = (name) => [name, name.split(/\s+/u)[0]].some((said) => said.length > 1 && namedAsWord(words, said));
  return people.some((person) => String(person.user_id) !== String(message?.authorUserId) &&
    (text.includes(`<@person:${person.user_id}>`) || named(String(person.name || "").trim())));
}

/** How many of the chat's text messages before a person's message talkingWith reads, newest first. */
const TALK_READ = 12;

/**
 * The bot a person is carrying on a conversation with in a room whose bots join in (D-129), or null: the bot whose reply
 * to them is the latest, when nothing since shows them turning to someone else. Its next message that calls no one
 * (addressedBots) is that bot's to answer, decided here in code and never by a model, so an engaged person is never
 * left without a reply. Read back from the message: a text message of theirs is skipped (they may write twice), unless
 * it turned to another person (turnsToPerson: then null); another person's message ends it (null); a bot's reply to a
 * bot, a hand-back line, a routine's and a discussion's are skipped; the first reply left is the one, if what it
 * answered (body.answers) is theirs among the ones read. One bounded read, TALK_READ messages, and none in a chat of
 * one person, or with its bots not joining in and none awake (D-174). Only a person's message is ever read for it: a
 * bot's message calls other bots by mention alone (R3), within BOT_TALK_LIMIT.
 * @param {import("./types.js").TurnRepository} turns
 * @param {string} chatId
 * @param {{ id: string | number, role: string, authorUserId?: string | number }} message the person's message
 * @param {{ people: object[], joinIn?: boolean, awake?: Set<string> | null }} present
 * @param {import("./types.js").CallOptions} call
 * @returns {Promise<string | null>}
 */
async function talkingWith(turns, chatId, message, { people, joinIn = false, awake = null }, call) {
  if ((!joinIn && !awake?.size) || people.length <= 1 || message.role === "bot") return null;
  const asker = String(message.authorUserId);
  const earlier = await turns.messages(chatId, { kind: "text", beforeId: String(message.id) }, { newestFirst: true, limit: TALK_READ }, call);
  for (const said of earlier) {
    if (said.role !== "bot") {
      if (String(said.authorUserId) === asker && !turnsToPerson(said, people)) continue;
      return null;
    }
    const body = said.body || {};
    if (body.answersBot || body.handBack || body.routine || body.discussion || !Number(body.answers)) continue;
    const answered = earlier.find((one) => String(one.id) === String(body.answers));
    return answered && answered.role !== "bot" && String(answered.authorUserId) === asker ? String(said.authorBotId) : null;
  }
  return null;
}

/**
 * The bots a person's message is for (addressedBots), with the bot the person is carrying on a conversation with read
 * from the chat (talkingWith): what a reply asked for, and a message that waited for a busy bot, are answered by.
 * @param {import("./types.js").TurnRepository} turns
 * @param {string} chatId
 * @param {object} message the person's message
 * @param {{ people: object[], bots: object[], joinIn?: boolean, awake?: Set<string> | null }} present
 * @param {import("./types.js").CallOptions} call
 */
export async function addressedFor(turns, chatId, message, present, call) {
  return addressedBots(message, { ...present, talkingWith: await talkingWith(turns, chatId, message, present, call) });
}
