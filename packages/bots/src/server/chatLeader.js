import { BotsError } from "./botsError.js";
import { leaderIn } from "./records/leader.js";

/**
 * The routines of the chat's seats given move to its leader (D-197: only the leader runs routines in its chat), each as
 * it is, and the chat says so with a line when any moved. Run in the change's transaction.
 * @param {{ work: object, messages: object }} records
 * @param {string} chatId
 * @param {string[]} fromChatBotIds
 * @param {{ chatBotId: string, botName: string }} leader
 * @param {object} txOptions
 */
export async function routinesToLeader({ work, messages }, chatId, fromChatBotIds, leader, txOptions) {
  const others = fromChatBotIds.map(String).filter((id) => id !== leader.chatBotId);
  const moved = await work.moveRoutines(others, leader.chatBotId, txOptions);
  if (!moved.length) return;
  const names = moved.map((routine) => `"${routine.name}"`).join(", ");
  const text = `${moved.length === 1 ? `The routine ${names} runs` : `The routines ${names} run`} as ${leader.botName} now, as it leads this chat.`;
  await messages.append(String(chatId), [{ kind: "event", role: "system", body: { event: "routines_moved", text } }], txOptions);
}

/** Routines as a line names them: `routine "A"` or `routines "A", "B"`. */
const named = (routines) => `${routines.length === 1 ? "routine" : "routines"} ${routines.map((routine) => `"${routine.name}"`).join(", ")}`;

/**
 * The routines of the chat's seats given, whose chat has no bot left, wait there, paused, for the next bot that joins
 * (D-197), and the chat says so with a line when there were any. Run in the change's transaction.
 */
async function routinesWait({ work, messages }, chatId, fromChatBotIds, txOptions) {
  const parked = await work.parkRoutines(fromChatBotIds, chatId, txOptions);
  if (!parked.length) return;
  const text = `The ${named(parked)} won't run until a bot joins this chat: paused, ${parked.length === 1 ? "it waits" : "they wait"} for one.`;
  await messages.append(String(chatId), [{ kind: "event", role: "system", body: { event: "routines_waiting", text } }], txOptions);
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
  await messages.append(String(chat.id), [{ kind: "event", role: "system", body: { event: "routines_taken", text } }], txOptions);
}

/** The chat's lead given to `next`, chosen so it keeps it, with the chat's line saying so. Run in the change's transaction. */
async function leadGoesTo({ chats, messages }, chatId, next, txOptions) {
  await chats.chooseLeader(chatId, next.chatBotId, txOptions);
  const text = `${next.botName} leads this chat now: it uses the chat's computer and runs its routines.`;
  await messages.append(String(chatId), [{ kind: "event", role: "system", body: { event: "leader", botId: next.botId, text } }], txOptions);
}

/**
 * A bot coming back from the archive (`seats`, its seats): in each chat where no leader is chosen and another bot has
 * led meanwhile, that bot is chosen, so the one coming back, first in the chat, doesn't take the lead and the
 * computer back silently, apart from the routines that went to the other (D-197). Run in the change's transaction, with
 * options reaching every chat.
 * @param {{ chats: object }} records
 * @param {Array<{ id: string, chatId: string }>} seats
 * @param {object} txOptions
 */
export async function leadershipStays({ chats }, seats, txOptions) {
  const chatIds = [...new Set(seats.map((seat) => seat.chatId))];
  if (!chatIds.length) return;
  const [rows, bots] = await Promise.all([chats.byIds(chatIds, txOptions), chats.botsOf(chatIds, txOptions)]);
  for (const chat of rows.filter((row) => row.lead_chat_bot_id == null)) {
    const leading = leaderIn(bots.get(String(chat.id)) ?? [], null);
    if (leading) await chats.chooseLeader(chat.id, leading.chatBotId, txOptions);
  }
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
 * @param {{ chats: object, work: object, messages: object }} records
 * @param {Array<{ id: string, chatId: string }>} seats
 * @param {object} txOptions
 * @param {{ leaving?: boolean }} [how]
 * @returns {Promise<string[]>} the chats whose lead passed or whose routines now wait: their people hear of it
 */
export async function leadershipPasses(records, seats, txOptions, { leaving = false } = {}) {
  const { chats } = records;
  const chatIds = [...new Set(seats.map((seat) => seat.chatId))];
  const changed = [];
  if (!chatIds.length) return changed;
  const [rows, bots] = await Promise.all([chats.byIds(chatIds, txOptions), chats.botsOf(chatIds, txOptions)]);
  for (const chat of rows) {
    const seat = seats.find((entry) => entry.chatId === String(chat.id));
    // As it was before it went: an archived bot is marked so already.
    const asBefore = (bot) => (String(bot.chat_bot_id) === seat.id ? { ...bot, archived_at: null } : bot);
    const inChat = (bots.get(String(chat.id)) ?? []).map(asBefore);
    const others = inChat.filter((bot) => String(bot.chat_bot_id) !== seat.id);
    if (leaving && !others.length) {
      await routinesWait(records, chat.id, [seat.id], txOptions);
      changed.push(String(chat.id));
    }
    if (leaderIn(inChat, chat.lead_chat_bot_id)?.chatBotId !== seat.id) continue;
    const next = leaderIn(others, null);
    if (!next) continue;
    await leadGoesTo(records, chat.id, next, txOptions);
    await routinesToLeader(records, chat.id, [seat.id], next, txOptions);
    changed.push(String(chat.id));
  }
  return changed;
}

/**
 * The people of each chat given hear that its members changed and that it has new lines: a lead that passed, routines
 * that moved or wait (D-197). A failure only warns: they see it on their next read.
 * @param {{ chats: object }} records
 * @param {{ publishEach: Function }} notices
 * @param {string[]} chatIds
 * @param {object} options reaching every chat (archives.forEveryone)
 */
export async function tellLeadChanges({ chats }, notices, chatIds, options) {
  if (!chatIds.length) return;
  const people = await chats.peopleOf(chatIds, options);
  for (const chatId of chatIds) {
    const to = (people.get(String(chatId)) ?? []).map((person) => String(person.user_id));
    await Promise.all([
      notices.publishEach("bots", to, { type: "chat", chatId: String(chatId), change: "members" }),
      notices.publishEach("bots", to, { type: "messages", chatId: String(chatId) })
    ]).catch((error) => console.warn("Telling people a chat's leader changed failed; they see it on their next read.", error));
  }
}

/**
 * Choosing the bot that leads a chat (D-197): alone it uses the chat's computer and runs its routines, so the other
 * bots' routines there move to it. Whoever may invite bots to the chat chooses it, among its bots that aren't archived;
 * the chat says so with a line, and its people hear of the change. The chat routes' service's (chatMembers.js), with its
 * readers and checks.
 * @param {{ chats: object, work: object, messages: object, notices: object, tell: Function, openChat: Function,
 *   requireMayInviteBots: Function, get: Function }} parts
 */
export function leaderChooser({ chats, work, messages, notices, tell, openChat, requireMayInviteBots, get }) {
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
    const people = (await chats.people(chat.id, options)).map((person) => person.user_id);
    await tell(people, chat.id, "members");
    await notices.publishEach("bots", people, { type: "messages", chatId: String(chat.id) })
      .catch((error) => console.warn("Telling people about a chat's new line failed; they see it on their next read.", error));
    return get(chat.id, options);
  };
}
