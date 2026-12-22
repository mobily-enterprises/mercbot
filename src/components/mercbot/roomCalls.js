import { botFace, chatTitle, directBotOf } from "./chatView.js";
import { initialsOf } from "./messageAuthors.js";
import { sceneOfChat } from "./roomScenes.js";
import { WAITING } from "./waitingMarks.js";

// A call from another room (amazing mode, P18, plan item 17, plan-review gap 4): what's for the person in a place they
// aren't looking at (the waiting model's calls, waitingMarks.js roomCalls) comes as that room's picture sliding in, its
// caller leaning out of the door, and rings, calmly. One call a room, its line updated in place; a room rings at most
// once in three minutes; news already there on load, resume or reconnect shows without ringing; while the person types,
// talks or drives the computer a call is a quiet pill that never rings. At most three show, newest first, the rest a
// "+n" on the last. Pure, so the rules are tested once; useRoomCalls.js keeps them live, MercbotRoomCall.vue draws them.

/** How many calls show at once. */
export const CALLS_SHOWN = 3;
/** A room rings at most once in this long, in ms; newer news meanwhile only changes its line. */
export const RING_EVERY_MS = 3 * 60 * 1000;
/** How long a ring plays: three wiggles of 300 ms. */
export const RING_MS = 900;
/** The key the shell provides its calls under (useRoomCalls.js). */
export const CALLS_KEY = Symbol("mercbot.room-calls");

/**
 * Whether a call rings now: news heard live (never news there on load, resume or reconnect), and the room hasn't rung in
 * the last three minutes; a room already called rings again only for news newer than what it last showed.
 * @param {{ chatId: string, ring: boolean, state: string, arrived: string, at: number }} call a waiting model's call
 * @param {{ rungAt: Record<string, number>, heardAt: Record<string, number> }} memory when each room last rang, and the
 *   news each last showed
 * @param {number} now
 */
export function ringsNow(call, memory, now) {
  const rang = memory.rungAt[call.chatId];
  if (rang != null && now - rang < RING_EVERY_MS) return false;
  if (call.ring) return true;
  const heard = memory.heardAt[call.chatId];
  return call.state === WAITING.CALLED && call.arrived === "live" && heard != null && call.at > heard;
}

/**
 * Who leans out of the calling room's door: whoever wrote its latest message (a bot by its face, a person by their
 * initials), else the person or bot it's with; null when no one is known.
 * @param {object} chat its row
 * @param {string} me
 * @returns {{ name: string, initials: string, bot: object | null } | null}
 */
export function callerOf(chat, me) {
  const latest = chat?.latest || null;
  const botMember = (botId) => (chat.bots || []).find((bot) => String(bot.botId) === String(botId));
  const person = (name) => ({ name, initials: initialsOf(name), bot: null });
  if (latest?.authorBotId != null && botMember(latest.authorBotId)) {
    const face = botFace(botMember(latest.authorBotId));
    return { name: face.name, initials: initialsOf(face.name), bot: face };
  }
  if (latest?.authorUserId != null && String(latest.authorUserId) !== String(me)) {
    const writer = (chat.people || []).find((each) => String(each.userId) === String(latest.authorUserId));
    const name = writer?.name || (chat.directPerson && String(chat.directPerson.userId) === String(latest.authorUserId) ? chat.directPerson.name : "");
    if (name) return person(name);
  }
  if (chat?.directPerson) return person(chat.directPerson.name);
  const bot = directBotOf(chat);
  return bot ? { name: bot.name, initials: initialsOf(bot.name), bot } : null;
}

/**
 * A call as it's drawn: `{ chatId, title, line, scene, bot, caller }`, `scene` the room's picture ("" for a den, drawn
 * as its bot, `bot`).
 * @param {{ chatId: string, line: string }} call
 * @param {object} chat its row
 * @param {string} me
 */
export function callView(call, chat, me) {
  const title = chatTitle(chat, me);
  const den = Boolean(chat.directBotId);
  return {
    chatId: String(call.chatId),
    title,
    line: call.line || title,
    scene: den ? "" : sceneOfChat(chat, title),
    bot: den ? directBotOf(chat) : null,
    caller: callerOf(chat, me)
  };
}
