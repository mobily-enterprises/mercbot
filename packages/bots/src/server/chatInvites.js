import { routinesTakenOver } from "./chatLeader.js";
import { BotsError } from "./botsError.js";
import { listInWords } from "@local/account/list-in-words";
import { ADD_LIMIT } from "./records/chatRepository.js";
import { BOT_WINDOW } from "./records/seatWindows.js";
import { createCallerReaders } from "./records/recordRows.js";

const { personOf } = createCallerReaders();
// An app's chat (D-147) takes its app's bot and at most this many others (the owner, 9 Dec).
export const APP_CHAT_GUESTS = 2;

/**
 * People of the home and bots (not an archived bot, D-108) added to a room at once, Invite's picks: people by someone
 * in it, bots by whoever may invite them (requireMayInviteBots), up to ADD_LIMIT of each, every one or none, in the
 * same statements however many. Those new to it are named in one line by whoever added them, "Pat added Kim and Ada."
 * (an event line of theirs, as a room's start line is, D-241), so the room says who was invited. Each new bot reads the
 * room's last BOT_WINDOW messages and what's said after, or from its first hand-off's card there when that's earlier
 * (O22); when there were more, a line of Mercbot's own (no one's, so it marks nothing unread) says so. Both in the same
 * transaction. Its people hear once of the members and once of the lines. The chat routes' service's (chatMembers.js),
 * with its readers, checks and notices. Someone who blocked the adder isn't added (refuseBlocked, D-227).
 * @param {{ records: object, notices: object, openChat: Function, requireInChat: Function, requireMayInviteBots: Function,
 *   tell: Function, get: Function, refuseBlocked: Function }} parts
 */
export function memberAdder({ records, notices, openChat, requireInChat, requireMayInviteBots, tell, get, refuseBlocked }) {
  const { chats, messages } = records;
  /** @param {{ people?: string[], bots?: string[] }} picks */
  return async function addMembers(chatId, { people = [], bots = [] } = {}, options) {
    const chat = await openChat(chatId, options);
    const [userIds, botIds] = [people, bots].map((ids) => (Array.isArray(ids) ? [...new Set(ids.map((id) => String(id ?? "")))] : []));
    // Whether the caller may add them comes first: someone refused learns nothing of the limits.
    if (userIds.length) await requireInChat(chat, options);
    if (botIds.length) await requireMayInviteBots(chat, options);
    if (!userIds.length && !botIds.length) throw new BotsError(400, "Pick someone to add.", { code: "bots_chat_add_none" });
    if (userIds.length > ADD_LIMIT || botIds.length > ADD_LIMIT) {
      throw new BotsError(400, `Add up to ${ADD_LIMIT} people and ${ADD_LIMIT} bots at a time.`, { code: "bots_chat_too_many" });
    }
    if (userIds.length) await refuseBlocked(userIds, options);
    const peopleNew = await chats.withTransaction(options, async (txOptions) => {
      const before = userIds.length ? new Set((await chats.people(chat.id, txOptions)).map((person) => String(person.user_id))) : new Set();
      const added = userIds.length > 0 && await chats.addPeople(chat.id, userIds, txOptions);
      const newPeople = added ? userIds.filter((id) => !before.has(id)) : [];
      const { seats, windowed } = botIds.length ? await chats.addBots(chat.id, botIds, txOptions) : { seats: [], windowed: false };
      // Counted after the add, under its lock on the chat, so two adds at once can't both pass; refused, none is added.
      if (seats.length && chat.bot_app_id && (await chats.bots(chat.id, txOptions)).length > APP_CHAT_GUESTS + 1) {
        throw new BotsError(409, `This app's chat already has ${APP_CHAT_GUESTS} other bots besides its own: take one out before bringing in another.`, {
          code: "bots_app_chat_full"
        });
      }
      // Routines waiting there with no bot become its leader's (D-197).
      if (botIds.length) await routinesTakenOver(records, chat.id, txOptions);
      if (!newPeople.length && !seats.length) return added;
      const adder = String(personOf(txOptions));
      const botsIn = async () => new Map((await chats.bots(chat.id, txOptions)).map((entry) => [String(entry.chat_bot_id), entry.name]));
      const [names, botNames] = await Promise.all([chats.names([adder, ...newPeople], txOptions), seats.length ? botsIn() : new Map()]);
      const adderName = names.get(adder) || "Someone";
      const who = [...newPeople.map((id) => names.get(id) || "someone"), ...seats.map((seat) => botNames.get(String(seat.id)) || "a bot")];
      const addedLine = { kind: "event", role: "user", body: { event: "members_added", text: `${adderName} added ${listInWords(who)}.`, authorName: adderName } };
      // One that worked on hand-offs here reads from the first one's card when that's earlier (O22).
      const windowLine = (seat) => `${botNames.get(String(seat.id)) || "The bot"} joined. ${
        seat.firstHandOff ? "It reads from its first hand-off here. Ask it" : `It reads the last ${BOT_WINDOW} messages; ask it`
      } to read further back.`;
      const windows = windowed ? seats.map((seat) => ({ kind: "event", role: "system", body: { event: "bot_window", text: windowLine(seat) } })) : [];
      await messages.append(chat.id, [addedLine, ...windows], txOptions);
      return added;
    });
    if (botIds.length || peopleNew) {
      const inIt = (await chats.people(chat.id, options)).map((person) => person.user_id);
      await tell(inIt, chat.id, "members", options);
      // Its people's open pages read the new lines.
      await notices.publishEach("bots", inIt, { type: "messages", chatId: String(chat.id) })
        .catch((error) => console.warn("Telling people about a chat's new line failed; they see it on their next read.", error));
    }
    return get(chat.id, options);
  };
}
