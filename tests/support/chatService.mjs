// The chat routes' service (chatMembers.js) on a test's bots' records, with stand-ins for what it reaches beyond them.
import { createChatMembers } from "../../packages/bots/src/server/chatMembers.js";

/**
 * The chat routes' service on `records`, keeping what it does beyond them: the news it tells people (`heard`, each with
 * the keys it went to, sorted), the deleted chats whose computers and files it asks to go (`removed`), the seats whose
 * work an archive asks the turns to pause (`paused`, workPause.js) and the bots asked to forget a chat (`forgot`).
 * @param {{ records: object, systemContext: Function }} parts the test's records and system context (startChatRecords)
 */
export function chatService({ records, systemContext }) {
  const heard = [];
  const removed = [];
  const paused = [];
  const forgot = [];
  const told = (keys, event) => heard.push({ keys: [...keys].sort((a, b) => a - b), ...event });
  const chats = createChatMembers({
    records,
    systemContext,
    notices: {
      publishEach: async (_topic, keys, event) => told(keys, event),
      // Several chats' news in one statement: each heard as its own chat's is.
      publishMany: async (_topic, news) => news.forEach(({ keys, event }) => told(keys, event))
    },
    computer: { chatRemoved: async (chat) => removed.push(chat) },
    pauseWork: async (seats, line) => {
      paused.push({ seats: seats.map((seat) => ({ ...seat })), text: line.text });
    },
    forget: async (botIds) => {
      forgot.push([...botIds]);
    }
  });
  return { chats, heard, removed, paused, forgot };
}
