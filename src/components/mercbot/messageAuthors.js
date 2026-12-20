import { botFace } from "./chatView.js";

// Who wrote each message in a chat, as the timeline shows them (D-112, plan 4.4): your own on the right; every other
// person's on the left with their name and initials; each bot's with its face and name. Pure, so the rules are tested
// once.

const SOMEONE = "Someone";

/**
 * Whether a chat has more than one bot or more than one person. Then the timeline names who wrote each message and the
 * composer's @ offers its members; a direct chat (one person, one bot) has neither.
 * @param {import("../../types.js").Chat | null} chat
 */
export const hasSeveral = (chat) => (chat?.bots?.length || 0) > 1 || (chat?.people?.length || 0) > 1;

/** A person's initials, as their avatar shows them: the first letters of their first two names, else two letters. */
export function initialsOf(name) {
  const words = String(name || "").trim().split(/\s+/u).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? `${words[0][0]}${words[1][0]}` : words[0].slice(0, 2)).toUpperCase();
}

/** The face of a bot gone from the home, as its messages show it. */
export const GONE_BOT = Object.freeze({ id: "gone", name: SOMEONE, color: null, shape: "cloud", archivedAt: null });

/**
 * The bot that asked a message's bot (O22, `body.askedBy`): its current name while the chat or the home has it, else the
 * name it had then; "" for a message no bot asked for.
 */
function askerOf(message, { chat, bots }) {
  return askerName(message.body?.askedBy, { chat, bots });
}

/** The name of the bot `askedBy` names (O22): its current one while the chat or the home has it, else the one it had then. */
function askerName(askedBy, { chat, bots }) {
  if (!askedBy) return "";
  const id = String(askedBy.botId);
  return (chat?.bots || []).find((bot) => String(bot.botId) === id)?.name || (bots || []).find((bot) => String(bot.id) === id)?.name || askedBy.name || "";
}

/**
 * Who wrote a message: `key` (the same for every message of one author), `name`, and either `person` with `initials`
 * or `bot`, a face for the avatar; `mine` for the person looking; `member` while they're still in the chat. The name is
 * the current one while the author is in the chat, the home's people or its bots; for one who has left or a bot that's
 * gone, the name the message was written under (body.authorName, R2); "Someone" only when an older message has none.
 * A bot not in the chat that another bot asked (O22, `body.askedBy`) is named with it: "Learner, asked by Mercbot".
 * Null for Mercbot's own lines.
 * @param {{ authorUserId?: string | null, authorBotId?: string | null, role: string, body?: { authorName?: string, askedBy?: { botId: string, name: string } } }} message
 * @param {{
 *   chat: import("../../types.js").Chat,
 *   people?: Array<{ id: string, name: string }> | null,
 *   bots?: Array<{ id: string, name: string, color?: string, shape?: string, archivedAt?: string | null }> | null,
 *   me?: string
 * }} where the open chat, the home's people and bots (null while they load), and the person looking
 */
export function authorOf(message, { chat, people = null, bots = null, me = "" }) {
  const written = message.body?.authorName || "";
  if (message.authorUserId != null) {
    const id = String(message.authorUserId);
    const inChat = (chat?.people || []).find((person) => String(person.userId) === id);
    const name = inChat?.name || (people || []).find((person) => String(person.id) === id)?.name || written;
    return {
      key: `person-${id}`,
      name: name || SOMEONE,
      person: true,
      initials: name ? initialsOf(name) : "?",
      mine: Boolean(me) && id === String(me),
      member: Boolean(inChat)
    };
  }
  if (message.authorBotId != null) {
    const id = String(message.authorBotId);
    const inChat = (chat?.bots || []).find((bot) => String(bot.botId) === id);
    const known = inChat ? botFace(inChat) : (bots || []).find((bot) => String(bot.id) === id);
    const bot = known
      ? { id, name: known.name, color: known.color, shape: known.shape, archivedAt: known.archivedAt ?? null }
      : { ...GONE_BOT, id, name: written || SOMEONE };
    const asker = inChat ? "" : askerOf(message, { chat, bots });
    return { key: `bot-${id}`, name: asker ? `${bot.name}, asked by ${asker}` : bot.name, bot, mine: false, member: Boolean(inChat) };
  }
  // A person or a bot whose account has gone from the home: what they said stays, under the name it was written under.
  if (message.role === "user") {
    return { key: `person-gone-${written}`, name: written || SOMEONE, person: true, initials: written ? initialsOf(written) : "?", mine: false, member: false };
  }
  if (message.role === "bot") return { key: `bot-gone-${written}`, name: written || SOMEONE, bot: { ...GONE_BOT, name: written || SOMEONE }, mine: false, member: false };
  return null;
}

/**
 * The faces of the bots working in a chat, as its status line draws them: each of the chat's own bots as it is, and a
 * bot another asked that isn't in the chat (O22, `asked`: the bot that asked each, by bot id) with its face from the
 * home's bots, named as the timeline names its lines, "Learner, asked by Mercbot", and `asked`. A bot neither in the chat
 * nor known to the home, or not asked, has no face.
 * @param {import("../../types.js").Chat | null} chat
 * @param {string[]} botIds the bots working there
 * @param {{ asked?: Record<string, { botId: string, name: string }>, bots?: Array<{ id: string, name: string, color?: string, shape?: string, archivedAt?: string | null }> | null }} [known]
 */
export function workingFaces(chat, botIds, { asked = {}, bots = null } = {}) {
  return botIds.flatMap((botId) => {
    const id = String(botId);
    const inChat = (chat?.bots || []).find((bot) => String(bot.botId) === id);
    if (inChat) return [botFace(inChat)];
    const known = asked[id] && (bots || []).find((bot) => String(bot.id) === id);
    if (!known) return [];
    const asker = askerName(asked[id], { chat, bots });
    return [{ id, name: asker ? `${known.name}, asked by ${asker}` : known.name, color: known.color, shape: known.shape, archivedAt: known.archivedAt ?? null, asked: true }];
  });
}

/**
 * Which side a message sits on: your own on the right ("user"), another person's ("other") and a bot's ("bot") on the
 * left, and Mercbot's own lines ("system").
 * @param {ReturnType<typeof authorOf>} author
 */
export function sideOf(author) {
  if (!author) return "system";
  if (author.mine) return "user";
  return author.person ? "other" : "bot";
}

/**
 * Whether a message carries its author's name and face: in a chat of several, everyone's but your own; in a direct
 * chat, only an author no longer in it.
 * @param {ReturnType<typeof authorOf>} author
 * @param {boolean} several the chat's hasSeveral
 */
export const isLabelled = (author, several) => Boolean(author) && !author.mine && (several || !author.member);

/**
 * A message's reactions as the server keeps them, one per person ("user:<id>") and per bot ("bot:<id>"): the person
 * looking's own, or null.
 * @param {{ body?: { reactions?: Record<string, string> } }} message
 * @param {string} me
 */
export const myReaction = (message, me) => (me && message.body?.reactions?.[`user:${me}`]) || null;

/**
 * Everyone's reactions on a message (D-114), people's and bots', as the timeline shows them: each emoji once, in the
 * order they came, with how many chose it and whether the person looking is one of them.
 * @param {{ body?: { reactions?: Record<string, string> } }} message
 * @param {string} me
 * @returns {Array<{ emoji: string, count: number, mine: boolean }>}
 */
export function reactionsOf(message, me) {
  const shown = new Map();
  for (const [who, emoji] of Object.entries(message.body?.reactions || {})) {
    if (!emoji) continue;
    const reaction = shown.get(emoji) || { emoji, count: 0, mine: false };
    reaction.count += 1;
    reaction.mine ||= Boolean(me) && who === `user:${me}`;
    shown.set(emoji, reaction);
  }
  return [...shown.values()];
}

/**
 * Whether the person looking may react to a message: a bot's, or another person's (D-114); never their own or
 * Mercbot's lines.
 * @param {{ role: string, authorUserId?: string | null }} message
 * @param {string} me
 */
export const mayReact = (message, me) => message.role === "bot" || (message.role === "user" && String(message.authorUserId ?? "") !== String(me));
