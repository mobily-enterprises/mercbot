import { chatTitle } from "./chatView.js";

// What's waiting for the person in each room (Amazing! P11, P18): a mention, a card only they answer, or plain unread,
// with one life cycle every place that shows it shares (door marks, picker marks, Mercbot's count, the pocket's
// Waiting, While you were away, calls) and every device follows:
//
//   new → called → dismissed → seen
//
// `new` is news nobody has shown yet; `called` once a call shows it; `dismissed` once the call is folded into a mark
// (×); `seen` once the person has been there: visiting the room, Mark all seen, or reading it on another device (the
// server's "read" news reads the room's row again, its unread and "@" gone). Only the server's word is shared between
// devices, so `called` and `dismissed` are each device's own; `seen` is everyone's. Muted, archived and unjoined rooms
// wait for nothing; the room open here is seen. Pure, so the rules are tested once; useWaitingMarks.js keeps it live.

/** The four states, in the order a room moves through them. */
export const WAITING = Object.freeze({ NEW: "new", CALLED: "called", DISMISSED: "dismissed", SEEN: "seen" });

const SETTLED_CHOICE = (body) => Boolean(body.chosen) || Boolean(body.inactive);

/**
 * Whether a message is a card still open, by its kind's own fields, as the timeline reads each: a question or approval
 * (choice) neither answered nor closed, a draft, secure form or hand-over ("Your turn") pending, a bot's request
 * waiting for an OK, an account to connect not yet connected.
 */
function isOpenCard(message) {
  const body = message?.body || {};
  switch (message?.kind) {
    case "choice": return !SETTLED_CHOICE(body);
    case "draft":
    case "secure_form":
    case "handover": return body.status === "pending";
    case "bot_request": return body.status === "waiting_approval";
    case "connect": return !body.soon && !body.signedIn && ["waiting", "connecting"].includes(body.status);
    default: return false;
  }
}

/**
 * Whether a card waits for `me`: open, and theirs to answer (botCards.js mayAnswerCard): the person it names, or, naming
 * no one, in their own chat with its bot.
 * @param {{ kind: string, body?: object }} message
 * @param {object} chat its chat's row
 * @param {string} me
 */
export function cardWaitsFor(message, chat, me) {
  if (!me || !isOpenCard(message)) return false;
  const named = message.body?.for;
  return named ? String(named.id) === String(me) : Boolean(chat?.directBotId);
}

const nameOfBot = (chat, botId) => (chat.bots || []).find((bot) => String(bot.botId) === String(botId))?.name || "Your bot";
const nameOfPerson = (chat, userId) => (chat.people || []).find((person) => String(person.userId) === String(userId))?.name ||
  chat.directPerson?.name || "Someone";

/** What a waiting card asks of the person, in one line: "Penny needs your OK: send the email?". */
export function cardLine(message, chat) {
  const bot = nameOfBot(chat, message.authorBotId);
  const body = message.body || {};
  switch (message.kind) {
    case "choice": return body.purpose === "approval"
      ? `${bot} needs your OK${body.question ? `: ${body.question}` : ""}`
      : `${bot} asks: ${body.question || "a question for you"}`;
    case "draft": return `${bot} has a draft for you to send or discard`;
    case "secure_form": return `${bot} needs you to fill in a form`;
    case "handover": return `Your turn${body.task ? `: ${body.task}` : ""}`;
    case "bot_request": return `${bot} needs your OK`;
    case "connect": return `${bot} needs you to connect ${body.app || "an account"}`;
    default: return "";
  }
}

/** Who wrote a message and what, as a call says it: "Anna, in Rome trip: can you check the dates?". */
function saidLine(chat, message, me) {
  const text = chat.preview || message?.preview || message?.body?.text || "";
  if (!message || !text) return text;
  const title = chatTitle(chat, me);
  const who = message.authorUserId ? nameOfPerson(chat, message.authorUserId) : message.authorBotId ? nameOfBot(chat, message.authorBotId) : "";
  if (!who) return text;
  // A quiet corner (a chat of two people, or one's own with a bot) is the writer's own place: no "in".
  return chat.directPerson || chat.directBotId ? `${who}: ${text}` : `${who}, in ${title}: ${text}`;
}

const mentionsMe = (message, me) => (message.body?.mentionedPeople || []).some((person) => String(person.id) === String(me));
const after = (message, readUpTo) => readUpTo == null || Number(message.id) > Number(readUpTo);

/**
 * What waits for the person in one chat, from its row (chatDirectory.js toChatRow, or the server's view with `place`)
 * and, when this page has loaded them, its messages: `{ mentions, waitingCards, unread, line, callable, target, news }`.
 * - `mentions`: messages mentioning them since they read it (at least 1 while the row's "@" is on, 0 once it's off);
 * - `waitingCards`: cards open for them (every one loaded, else the latest message's, and a bot's "Your turn" task);
 * - `unread`: the row's unread mark;
 * - `line`: what a call, a pocket row or the digest says: the newest card's ask, else who wrote what, else the task;
 * - `callable`: whether it calls (P18): a mention, a card, or a person writing in a quiet corner; plain unread in a
 *   room is a mark alone;
 * - `target`: the message a call's Go there lands on: the newest waiting card, else the newest mention, else the latest;
 * - `news`: what it is now, which changes with anything new, so a seen room stays seen until something new comes.
 * @param {object} chat
 * @param {{ me: string, messages?: Array<object> | null }} options
 */
export function waitingOf(chat, { me, messages = null }) {
  const place = chat.place || {};
  const unread = Boolean(chat.unread ?? place.unread);
  const mentioned = Boolean(chat.mentioned ?? place.mentioned);
  const readUpTo = chat.readUpTo ?? place.readUpTo ?? null;
  const latest = chat.latest || null;
  const loaded = Array.isArray(messages) && messages.length ? messages : null;

  const cards = loaded ? loaded.filter((message) => cardWaitsFor(message, chat, me)) : latest && cardWaitsFor(latest, chat, me) ? [latest] : [];
  // A bot's "Your turn" waits on its seat (chatView.js waitingTaskOf); its hand-over card, when loaded, is that same one.
  const tasks = (chat.bots || []).filter((bot) => bot.waitingTask);
  const handovers = cards.filter((card) => card.kind === "handover").length;
  const waitingCards = cards.length + Math.max(0, tasks.length - handovers);

  const mentioning = mentioned && loaded ? loaded.filter((message) => after(message, readUpTo) && String(message.authorUserId || "") !== String(me) && mentionsMe(message, me)) : [];
  const mentions = mentioned ? Math.max(1, mentioning.length) : 0;

  const newestCard = cards.at(-1) || null;
  const line = newestCard ? cardLine(newestCard, chat)
    : mentions || unread ? saidLine(chat, latest, me)
      : tasks.length ? `Waiting for you: ${tasks[0].waitingTask}`
        : "";
  const callable = mentions > 0 || waitingCards > 0 || (unread && Boolean(chat.directPerson));
  const target = String(newestCard?.id ?? mentioning.at(-1)?.id ?? latest?.id ?? "") || null;
  const news = [latest?.id ?? "", mentions, cards.map((card) => card.id).join(","), tasks.map((bot) => bot.waitingTask).join(","), unread ? 1 : 0].join("|");
  return { mentions, waitingCards, unread, line, callable, target, news };
}

/** Whether a chat can wait for the person at all: theirs (not a public room they only read), in use, and not muted. */
const listens = (chat) => !chat.visiting && chat.place != null && !chat.archivedAt && !(chat.muted ?? chat.place.muted);

/** Whether a room's news reaches the person afresh: unread there, or a mention. Cards alone don't (they stay marks). */
const unseen = (info) => info.unread || info.mentions > 0;

/**
 * Each room's waiting entry after the chat list (or a loaded chat's messages) changed: `{ [chatId]: { chatId, state,
 * mentions, waitingCards, unread, line, callable, target, news, arrived, at } }`. `arrived` is "live" for news heard
 * while the page was open (a call may ring), "load" for news already there on load, resume or reconnect (a call shows
 * without ringing, gap 4); `at` when it last changed.
 *
 * Rules: the open room is seen. A room with nothing unseen is seen (read here or on another device). New news in a
 * seen room is `new`. News in a room already `new` or `called` changes its line in place, never its state (one call
 * per room). A `dismissed` room calls again (back to `new`) only for more that calls: another mention or card, or a
 * quiet corner's person writing; plain unread there stays a mark. Muted, archived and unjoined rooms have no entry.
 * @param {Record<string, object>} previous the entries before (empty at first)
 * @param {Array<object>} chats the chat list's rows
 * @param {{ me: string, openId?: string, messagesByChat?: Record<string, Array<object>>, live?: boolean, now?: number }} options
 */
export function nextWaiting(previous, chats, { me, openId = "", messagesByChat = {}, live = true, now = Date.now() }) {
  const next = {};
  for (const chat of chats) {
    if (!listens(chat)) continue;
    const id = String(chat.id);
    const info = waitingOf(chat, { me, messages: messagesByChat[id] || null });
    const before = previous[id];
    const entry = (state, changes = {}) => ({
      chatId: id,
      ...info,
      // Seen: nothing unseen shows for it (a "Mark all seen" before the server's answer), its cards stay marks.
      ...(state === WAITING.SEEN ? { mentions: 0, unread: false, callable: false } : {}),
      state,
      arrived: before?.arrived ?? (live ? "live" : "load"),
      at: before?.at ?? now,
      seenNews: before?.seenNews ?? null,
      ...changes
    });
    const fresh = { arrived: live ? "live" : "load", at: now };
    if (id === String(openId) || !unseen(info)) next[id] = entry(WAITING.SEEN, { seenNews: info.news });
    else if (!before) next[id] = entry(WAITING.NEW, fresh);
    else if (before.state === WAITING.SEEN) next[id] = before.seenNews === info.news ? entry(WAITING.SEEN) : entry(WAITING.NEW, fresh);
    else if (before.news === info.news) next[id] = entry(before.state);
    else if (before.state === WAITING.DISMISSED) next[id] = callsAgain(before, info) ? entry(WAITING.NEW, fresh) : entry(WAITING.DISMISSED);
    // Its news changed: heard live, or there as the page came back (load, resume, reconnect), which never rings.
    else next[id] = entry(before.state, { at: now, arrived: live ? "live" : "load" });
  }
  return next;
}

/** A dismissed room's new news calls again only when there's more that calls than when it was dismissed. */
const callsAgain = (before, info) => info.callable &&
  (info.mentions > before.mentions || info.waitingCards > before.waitingCards || (info.unread && !before.unread) || !before.callable);

const moved = (marks, chatId, from, to, changes = {}) => {
  const entry = marks[String(chatId)];
  if (!entry || !from.includes(entry.state)) return marks;
  return { ...marks, [entry.chatId]: { ...entry, state: to, ...changes } };
};

/** A call showed the room's news: `new` → `called`. */
export const markCalled = (marks, chatId) => moved(marks, chatId, [WAITING.NEW], WAITING.CALLED);

/** The call was folded into a mark (×): `new` or `called` → `dismissed`. */
export const markDismissed = (marks, chatId) => moved(marks, chatId, [WAITING.NEW, WAITING.CALLED], WAITING.DISMISSED);

/** The person went there (or read it elsewhere): anything → `seen`, until something new comes. */
export const markSeen = (marks, chatId) => {
  const entry = marks[String(chatId)];
  return entry ? moved(marks, chatId, [WAITING.NEW, WAITING.CALLED, WAITING.DISMISSED], WAITING.SEEN, { seenNews: entry.news, mentions: 0, unread: false, callable: false }) : marks;
};

/** Mark all seen: every room → `seen`. */
export const markAllSeen = (marks) => Object.keys(marks).reduce((all, chatId) => markSeen(all, chatId), marks);

const newestFirst = (a, b) => b.at - a.at || Number(b.chatId) - Number(a.chatId);

/** The rooms with something waiting the person hasn't seen, newest first: the pocket's Waiting, the digest's rows. */
export const waitingRooms = (marks) => Object.values(marks).filter((entry) => entry.state !== WAITING.SEEN).sort(newestFirst);

/** Mercbot's count: how many rooms have something waiting the person hasn't seen. */
export const waitingCount = (marks) => waitingRooms(marks).length;

/**
 * The calls to show (item 17's input): rooms `new` or `called` whose news calls, newest first, each saying whether it
 * may ring (`ring`: news heard live and not yet called; news there on load, resume or reconnect shows without ringing).
 * A called room's newer news changes its line and `at` in place; whether that rings again (at most once in 3 minutes)
 * is the call's own rule.
 */
export const roomCalls = (marks) => Object.values(marks)
  .filter((entry) => entry.callable && (entry.state === WAITING.NEW || entry.state === WAITING.CALLED))
  .sort(newestFirst)
  .map((entry) => ({ ...entry, ring: entry.state === WAITING.NEW && entry.arrived === "live" }));

/**
 * The mark a room's door, picker tile or row shows: "card" (a hand) while a card waits for the person, else "mention"
 * ("@") or "unread" (a dot) until it's seen; "" for none.
 */
export function waitingMark(entry) {
  if (!entry) return "";
  if (entry.waitingCards > 0) return "card";
  if (entry.state === WAITING.SEEN) return "";
  return entry.mentions > 0 ? "mention" : entry.unread ? "unread" : "";
}
