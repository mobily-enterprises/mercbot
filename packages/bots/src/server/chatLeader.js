import { BotsError } from "./botsError.js";
import { listInWords } from "@local/account/list-in-words";
import { leaderIn } from "./records/leader.js";
import { createCallerReaders } from "./records/recordRows.js";

const { homeOf } = createCallerReaders();

/** Routines as a line names them: `routine "A"` or `routines "A" and "B"`. */
const named = (routines) => `${routines.length === 1 ? "routine" : "routines"} ${listInWords(routines.map((routine) => `"${routine.name}"`))}`;

/** The chat's line about its lead or its routines (`body`: its event and text). Run in the change's transaction. */
const postLine = (messages, chatId, body, txOptions) => messages.append(String(chatId), [{ kind: "event", role: "system", body }], txOptions);

/** The line saying `next` leads the chat now. */
const leaderLine = (next) => ({ event: "leader", botId: next.botId, text: `${next.botName} leads this chat now: it uses the chat's computer and runs its routines.` });
/** The line saying the routines moved to the chat's leader `next`. */
const movedLine = (moved, next) => ({
  event: "routines_moved",
  text: `The ${named(moved)} ${moved.length === 1 ? "runs" : "run"} as ${next.botName} now, as it leads this chat.`
});
/** The line saying the routines wait, paused, for a bot to join the chat. */
const waitingLine = (parked) => ({
  event: "routines_waiting",
  text: `The ${named(parked)} won't run until a bot joins this chat: paused, ${parked.length === 1 ? "it waits" : "they wait"} for one.`
});

/**
 * The routines of the chat's seats given move to its leader (D-197: only the leader runs routines in its chat), each as
 * it is, and the chat says so with a line when any moved. Run in the change's transaction.
 * @param {{ work: object, messages: object }} records
 * @param {string} chatId
 * @param {string[]} fromChatBotIds
 * @param {{ chatBotId: string, botName: string }} leader
 * @param {object} txOptions
 */
async function routinesToLeader({ work, messages }, chatId, fromChatBotIds, leader, txOptions) {
  const others = fromChatBotIds.map(String).filter((id) => id !== leader.chatBotId);
  const moved = await work.moveRoutines(others, leader.chatBotId, txOptions);
  if (!moved.length) return;
  await postLine(messages, chatId, movedLine(moved, leader), txOptions);
}

/**
 * The routines of the chat's seats given, whose chat has no bot left, wait there, paused, for the next bot that joins
 * (D-197), and the chat says so with a line when there were any. Run in the change's transaction.
 */
async function routinesWait({ work, messages }, chatId, fromChatBotIds, txOptions) {
  const parked = await work.parkRoutines(fromChatBotIds, chatId, txOptions);
  if (!parked.length) return;
  await postLine(messages, chatId, waitingLine(parked), txOptions);
}

/**
 * A bot joined a chat: the routines waiting there with no bot (D-197) become its leader's, still paused, with a line
 * saying so. Run in the change's transaction.
 * @param {{ chats: object, work: object, messages: object }} records
 * @param {string} chatId
 * @param {object} txOptions
 */
export async function routinesTakenOver(records, chatId, txOptions) {
  const { chats, work, messages } = records;
  const chat = await chats.lock(chatId, txOptions);
  const leader = leaderIn(await chats.bots(chat.id, txOptions), chat.lead_chat_bot_id);
  if (!leader) return;
  const taken = await work.takeRoutines(chat.id, leader.chatBotId, txOptions);
  if (!taken.length) return;
  const it = taken.length === 1 ? "it" : "them";
  const text = `${leader.botName} takes over the paused ${named(taken)}: resume ${it} when you want ${it} to run.`;
  await postLine(messages, chat.id, { event: "routines_taken", text }, txOptions);
}

/** The chat's lead given to `next`, chosen so it keeps it, with the chat's line saying so. Run in the change's transaction. */
async function leadGoesTo({ chats, messages }, chatId, next, txOptions) {
  await chats.chooseLeader(chatId, next.chatBotId, txOptions);
  await postLine(messages, chatId, leaderLine(next), txOptions);
}

/**
 * A bot coming back from the archive (`seats`, its seats): in each chat where no leader is chosen and another bot has
 * led meanwhile, that bot is chosen, so the one coming back, first in the chat, doesn't take the lead and the
 * computer back silently, apart from the routines that went to the other (D-197). Run in the change's transaction, with
 * options reaching every chat: two reads and one write, however many chats.
 * @param {{ chats: object }} records
 * @param {Array<{ id: string, chatId: string }>} seats
 * @param {object} txOptions
 */
export async function leadershipStays({ chats }, seats, txOptions) {
  const chatIds = [...new Set(seats.map((seat) => seat.chatId))];
  if (!chatIds.length) return;
  const [rows, bots] = await Promise.all([chats.byIds(chatIds, txOptions), chats.botsOf(chatIds, txOptions)]);
  const choices = rows.filter((row) => row.lead_chat_bot_id == null).flatMap((chat) => {
    const leading = leaderIn(bots.get(String(chat.id)) ?? [], null);
    return leading ? [{ id: String(chat.id), leadChatBotId: leading.chatBotId }] : [];
  });
  await chats.chooseLeaders(choices, txOptions);
}

/**
 * A bot taken out of a chat, answering whether it was in it: its routines there go first to the bot that leads once
 * it's gone (D-197), before its seat goes and takes them along; with no bot left they wait there, paused, for the next.
 * @param {{ chats: object, work: object, messages: object }} records
 * @param {string} chatId
 * @param {string} botId
 * @param {object} options
 */
export function botLeaves(records, chatId, botId, options) {
  const { chats } = records;
  return chats.withTransaction(options, async (txOptions) => {
    const chat = await chats.lock(chatId, txOptions);
    const bots = await chats.bots(chat.id, txOptions);
    const leaving = bots.find((bot) => String(bot.bot_id) === String(botId));
    if (!leaving) return false;
    const others = bots.filter((bot) => bot !== leaving);
    const next = leaderIn(others, chat.lead_chat_bot_id);
    // The leader taken out: the next is chosen, with a line, so a bot coming back later can't move it silently.
    const led = leaderIn(bots, chat.lead_chat_bot_id)?.chatBotId === String(leaving.chat_bot_id);
    if (next && led) await leadGoesTo(records, chat.id, next, txOptions);
    if (next) await routinesToLeader(records, chat.id, [leaving.chat_bot_id], next, txOptions);
    else if (!others.length) await routinesWait(records, chat.id, [leaving.chat_bot_id], txOptions);
    return chats.removeBot(chat.id, String(botId), txOptions);
  });
}

/**
 * A bot going away from its chats, archived or deleted (`seats`, its seats there): in each chat it leads that has
 * another bot to lead, the next bot in the chat leads from now on, chosen so it keeps leading if this one comes back,
 * the chat says so, and the bot's routines there move to it (D-197: leadership passes on, nothing stops running). Run
 * first in the change's transaction, with options reaching every chat (archives.forEveryone). With `leaving` (a bot
 * deleted: its seats go), a chat it leaves with no bot at all keeps its routines, paused, for the next bot that joins.
 * However many chats: two reads of them, one write of their leaders, one read and one write of the routines, and one
 * insert of the lines.
 * @param {{ chats: object, work: object, messages: object }} records
 * @param {Array<{ id: string, chatId: string }>} seats
 * @param {object} txOptions
 * @param {{ leaving?: boolean }} [how]
 * @returns {Promise<string[]>} the chats whose lead passed or whose routines now wait: their people hear of it
 */
export async function leadershipPasses(records, seats, txOptions, { leaving = false } = {}) {
  const { chats, work, messages } = records;
  const chatIds = [...new Set(seats.map((seat) => seat.chatId))];
  if (!chatIds.length) return [];
  const [rows, bots] = await Promise.all([chats.byIds(chatIds, txOptions), chats.botsOf(chatIds, txOptions)]);
  const seatIn = new Map(seats.map((seat) => [String(seat.chatId), String(seat.id)]));
  // Each chat's change, in id order: the bot that leads it next, or with no bot left (leaving) none, its routines waiting.
  const changes = rows.flatMap((chat) => {
    const seat = seatIn.get(String(chat.id));
    // As it was before it went: an archived bot is marked so already.
    const asBefore = (bot) => (String(bot.chat_bot_id) === seat ? { ...bot, archived_at: null } : bot);
    const inChat = (bots.get(String(chat.id)) ?? []).map(asBefore);
    const others = inChat.filter((bot) => String(bot.chat_bot_id) !== seat);
    if (leaving && !others.length) return [{ chatId: String(chat.id), seat, next: null }];
    if (leaderIn(inChat, chat.lead_chat_bot_id)?.chatBotId !== seat) return [];
    const next = leaderIn(others, null);
    return next ? [{ chatId: String(chat.id), seat, next }] : [];
  });
  if (!changes.length) return [];
  const passing = changes.filter((change) => change.next);
  await chats.chooseLeaders(passing.map((change) => ({ id: change.chatId, leadChatBotId: change.next.chatBotId })), txOptions);
  const moved = Map.groupBy(await work.passRoutinesOn(changes.map((change) => (change.next
    ? { fromChatBotId: change.seat, toChatBotId: change.next.chatBotId }
    : { fromChatBotId: change.seat, waitIn: change.chatId })), txOptions), (routine) => routine.chatBotId);
  const lines = changes.flatMap(({ chatId, seat, next }) => {
    const routines = moved.get(seat) ?? [];
    if (!next) return routines.length ? [{ chatId, kind: "event", body: waitingLine(routines) }] : [];
    return [{ chatId, kind: "event", body: leaderLine(next) }, ...(routines.length ? [{ chatId, kind: "event", body: movedLine(routines, next) }] : [])];
  });
  await messages.appendLines(lines, txOptions);
  return changes.map((change) => change.chatId);
}

/**
 * The people of each chat given hear that its members changed and that it has new lines: a lead that passed, routines
 * that moved or wait (D-197), in one statement however many chats. A failure only warns: they see it on their next read.
 * @param {{ chats: object }} records
 * @param {{ publishMany: Function }} notices
 * @param {string[]} chatIds
 * @param {object} options reaching every chat (archives.forEveryone), in their home, which each chat's notice names
 */
export async function tellLeadChanges({ chats }, notices, chatIds, options) {
  if (!chatIds.length) return;
  const people = await chats.peopleOf(chatIds, options);
  const homeId = String(homeOf(options));
  const news = chatIds.flatMap((chatId) => {
    const keys = (people.get(String(chatId)) ?? []).map((person) => String(person.user_id));
    return [
      { keys, event: { type: "chat", chatId: String(chatId), change: "members", homeId } },
      { keys, event: { type: "messages", chatId: String(chatId) } }
    ];
  });
  await notices.publishMany("bots", news)
    .catch((error) => console.warn("Telling people a chat's leader changed failed; they see it on their next read.", error));
}

/**
 * Choosing the bot that leads a chat (D-197): alone it uses the chat's computer and runs its routines, so the other
 * bots' routines there move to it. Whoever may invite bots to the chat chooses it, among its bots that aren't archived;
 * the chat says so with a line, and its people hear of the change. The chat routes' service's (chatMembers.js), with its
 * readers and checks.
 * @param {{ chats: object, work: object, messages: object, notices: object, openChat: Function,
 *   requireMayInviteBots: Function, get: Function }} parts
 */
export function leaderChooser({ chats, work, messages, notices, openChat, requireMayInviteBots, get }) {
  return async function chooseLeader(chatId, botId, options) {
    const chat = await openChat(chatId, options);
    await requireMayInviteBots(chat, options);
    // Read with the chat locked, so a bot taken out meanwhile is refused as not in it.
    await chats.withTransaction(options, async (txOptions) => {
      await chats.lock(chat.id, txOptions);
      const bots = await chats.bots(chat.id, txOptions);
      const bot = bots.find((entry) => String(entry.bot_id) === String(botId ?? ""));
      if (!bot) throw new BotsError(404, "That bot isn't in this chat.", { code: "bots_not_in_chat" });
      if (bot.archived_at) throw new BotsError(409, `${bot.name} is archived, so it can't lead this chat.`, { code: "bots_bot_archived" });
      const next = { chatBotId: String(bot.chat_bot_id), botId: String(bot.bot_id), botName: bot.name };
      await leadGoesTo({ chats, messages }, chat.id, next, txOptions);
      await routinesToLeader({ work, messages }, chat.id, bots.map((entry) => entry.chat_bot_id), next, txOptions);
    });
    await tellLeadChanges({ chats }, notices, [chat.id], options);
    return get(chat.id, options);
  };
}
