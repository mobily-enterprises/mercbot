import { AppError } from "@jskit-ai/kernel/server/runtime/errors";
import { CHAT_ARCHIVED } from "@local/files/chat-archived";

/**
 * A refusal a bots route answers with its status, message and code (`{ error, code, params }`), such as 404 "Bot not found.".
 */
class BotsError extends AppError {
  /**
   * @param {number} status The HTTP status the route answers with.
   * @param {string} message The sentence the person sees.
   * @param {{ code: string, params?: object }} options The refusal's own code, and the values its sentence names.
   */
  constructor(status, message, options) {
    super(status, message, options);
    this.name = "BotsError";
  }
}

/** A bot that isn't the home's, or an id that is no bot's: 404, as for one nobody made. */
const botNotFound = () => new BotsError(404, "Bot not found.", { code: "bots_bot_not_found" });

/** A chat the caller can't open, as for one nobody made (404): which of the two it is stays unsaid. */
const chatNotFound = () => new BotsError(404, "That chat isn't there, or it's private.", { code: "bots_chat_not_found" });

/** What writing in an archived chat answers (D-101): it is read-only until someone unarchives it. */
const archivedRefusal = () => new BotsError(CHAT_ARCHIVED.status, CHAT_ARCHIVED.message, { code: CHAT_ARCHIVED.code });

/** Someone who isn't an active member of the home, or an id that is no one's: 404. */
const personNotFound = () => new BotsError(404, "That person isn't in this home.", { code: "bots_person_not_found" });

/**
 * What writing to an archived bot answers (D-108): its chats are read-only until someone resumes it (its card's Resume).
 * @param {{ name: string }} bot
 */
const archivedBotRefusal = (bot) =>
  new BotsError(409, `${bot.name} is archived. Resume it to continue.`, { code: "bots_bot_archived", params: { name: bot.name } });

/**
 * What a private chat answers to anyone added to it, and to a new title: a person's chat with a bot is theirs with that
 * bot, and a chat between two people is theirs alone.
 * @param {{ direct_person_id?: string | null }} chat
 */
const directChatRefusal = (chat) => (chat.direct_person_id
  ? new BotsError(409, "A private chat between two people takes nobody else.", { code: "bots_chat_direct" })
  : new BotsError(409, "A private chat with a bot is one person's with one bot. Continue with others to bring others in.", { code: "bots_chat_direct" }));

export { BotsError, archivedBotRefusal, archivedRefusal, botNotFound, chatNotFound, directChatRefusal, personNotFound };
