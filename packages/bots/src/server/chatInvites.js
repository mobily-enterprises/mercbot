import { routinesTakenOver } from "./chatLeader.js";
import { BotsError } from "./botsError.js";
import { ADD_LIMIT } from "./records/chatRepository.js";
import { BOT_WINDOW } from "./records/seatWindows.js";

/**
 * People of the home and bots (not an archived bot, D-108) added to a room at once, Invite's picks: people by someone
 * in it, bots by whoever may invite them (requireMayInviteBots), up to ADD_LIMIT of each, every one or none, in the
 * same statements however many. Each new bot reads the room's last BOT_WINDOW messages and what's said after; when
 * there were more, a line of Mercbot's own (no one's, so it marks nothing unread) says so, in the same transaction. Its
 * people hear once. The chat routes' service's (chatMembers.js), with its readers, checks and notices.
 * @param {{ records: object, notices: object, openChat: Function, requireInChat: Function, requireMayInviteBots: Function,
 *   tell: Function, told: Function, get: Function }} parts
 */
export function memberAdder({ records, notices, openChat, requireInChat, requireMayInviteBots, tell, told, get }) {
  const { chats, messages } = records;
  /** @param {{ people?: string[], bots?: string[] }} picks */
  return async function addMembers(chatId, { people = [], bots = [] } = {}, options) {
    const chat = await openChat(chatId, options);
    const [userIds, botIds] = [people, bots].map((ids) => (Array.isArray(ids) ? [...new Set(ids.map((id) => String(id ?? "")))] : []));
    if (!userIds.length && !botIds.length) throw new BotsError(400, "Pick someone to add.", { code: "bots_chat_add_none" });
    if (userIds.length > ADD_LIMIT || botIds.length > ADD_LIMIT) {
      throw new BotsError(400, `Add up to ${ADD_LIMIT} people and ${ADD_LIMIT} bots at a time.`, { code: "bots_chat_too_many" });
    }
    if (userIds.length) await requireInChat(chat, options);
    if (botIds.length) await requireMayInviteBots(chat, options);
    const peopleNew = await chats.withTransaction(options, async (txOptions) => {
      const added = userIds.length > 0 && await chats.addPeople(chat.id, userIds, txOptions);
      if (!botIds.length) return added;
      const { seats, windowed } = await chats.addBots(chat.id, botIds, txOptions);
      // Routines waiting there with no bot become its leader's (D-197).
      await routinesTakenOver(records, chat.id, txOptions);
      if (!windowed) return added;
      const named = new Map((await chats.bots(chat.id, txOptions)).map((entry) => [String(entry.chat_bot_id), entry.name]));
      const line = (seat) => `${named.get(String(seat.id)) || "The bot"} joined. It reads the last ${BOT_WINDOW} messages; ask it to read further back.`;
      await messages.append(chat.id, seats.map((seat) => ({ kind: "event", role: "system", body: { event: "bot_window", text: line(seat) } })), txOptions);
      return added;
    });
    if (botIds.length) {
      const inIt = (await chats.people(chat.id, options)).map((person) => person.user_id);
      await tell(inIt, chat.id, "members");
      // Its people's open pages read the joined lines.
      await notices.publishEach("bots", inIt, { type: "messages", chatId: String(chat.id) })
        .catch((error) => console.warn("Telling people about a chat's new line failed; they see it on their next read.", error));
    } else if (peopleNew) {
      await told(chat.id, "members", options);
    }
    return get(chat.id, options);
  };
}
