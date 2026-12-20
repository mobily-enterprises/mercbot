import { AWAKE_MS, awakeBots, latestReplies, wakesBot } from "@local/bots/shared/awake";
import { saysBots } from "@local/bots/shared/calling";

// Sleeping bots in a chat whose bots don't join in (D-174): a bot listens there for AWAKE_MS after its latest reply to a
// person, then sleeps until it's called again. Chat details shows which bots are asleep, and the timeline says so once
// under the first message of the person's that its sleep left unanswered. Pure, so the rules are tested once.

/**
 * Whether a chat's bots can sleep: a chat of several people with its switch off. Alone, every bot answers (R3); on,
 * every bot listens all the time.
 * @param {{ botsJoinIn?: boolean, directBotId?: string | null, people?: unknown[] } | null} chat
 */
const botsSleepIn = (chat) => Boolean(chat) && !chat.botsJoinIn && !chat.directBotId && (chat.people?.length || 0) > 1;

/**
 * The ids of the chat's bots asleep at `now`, from the messages the page has.
 * @param {{ botsJoinIn?: boolean, directBotId?: string | null, people?: unknown[], bots?: Array<{ botId: string | number, archived?: boolean }> } | null} chat
 * @param {Array<object>} messages
 * @param {number} now ms
 */
export function asleepBots(chat, messages, now) {
  if (!botsSleepIn(chat)) return new Set();
  const awake = awakeBots(messages, now);
  return new Set((chat.bots || []).filter((bot) => !bot.archived && !awake.has(String(bot.botId))).map((bot) => String(bot.botId)));
}

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * Whether a person's message calls a bot itself: an @-mention, @everyone or "bots" as a word (D-316), a reply to a
 * bot's message, or the sleeping bot named as a word, any of which wakes it.
 */
function callsABot(message, name) {
  const text = String(message.body?.text || "");
  if (/<@bot:\d+>|<@everyone>/u.test(text) || saysBots(text) || message.body?.replyTo?.botId) return true;
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped(name)}(?![\\p{L}\\p{N}_])`, "iu").test(text.replace(/<@[^>]+>/gu, " "));
}

/**
 * The notes "Name is asleep" the timeline shows: message id → the bot's name, under a message of the person looking
 * (`me`) that calls no bot, written once the bot they were talking with (the latest to reply to a person before it) was
 * asleep. One note for each of that bot's sleeps: a later message of theirs before it wakes again gets none.
 * @param {{ botsJoinIn?: boolean, directBotId?: string | null, people?: unknown[], bots?: Array<{ botId: string | number, name: string, archived?: boolean }> } | null} chat
 * @param {Array<{ id: string | number, role?: string, authorUserId?: string | number | null, authorBotId?: string | number | null, createdAt?: string, body?: object }>} messages oldest first
 * @param {string} me
 */
export function asleepNotes(chat, messages, me) {
  const notes = new Map();
  if (!botsSleepIn(chat) || !me) return notes;
  const noted = new Set();
  let talking = null;
  for (const message of messages) {
    if (wakesBot(message)) {
      const [[botId, reply] = []] = latestReplies([message]);
      if (reply) talking = { ...reply, botId };
      continue;
    }
    if (message.role !== "user" || String(message.authorUserId) !== String(me) || !talking || noted.has(talking.id)) continue;
    const bot = (chat.bots || []).find((entry) => String(entry.botId) === talking.botId && !entry.archived);
    const at = new Date(message.createdAt).getTime();
    if (!bot || callsABot(message, bot.name) || !(at - talking.at >= AWAKE_MS)) continue;
    notes.set(String(message.id), bot.name);
    noted.add(talking.id);
  }
  return notes;
}

/**
 * The timeline's items with each note "Name is asleep" after its message (asleepNotes): the note is an item of its own,
 * centred, as a gap's stamp is.
 * @param {Array<{ id: string | number }>} items the timeline's items, messages among them
 * @param {Parameters<typeof asleepNotes>[0]} chat
 * @param {Parameters<typeof asleepNotes>[1]} messages
 * @param {string} me
 */
export function withAsleepNotes(items, chat, messages, me) {
  const notes = asleepNotes(chat, messages, me);
  if (!notes.size) return items;
  return items.flatMap((item) => {
    const name = notes.get(String(item.id));
    return name ? [item, { id: `asleep-${item.id}`, kind: "asleep-note", body: { text: `${name} is asleep. @${name} to wake it up.` } }] : [item];
  });
}
