import { botsApi } from "./botsApi.js";
import { chatsApi } from "./chatsApi.js";
import { filesApi } from "./filesApi.js";

// The Undo of a change a bot made at once when the person asked (manage's room, member and file actions: the server's
// roomTools.js), from its line's `body.undo`: the change back, through the same routes Classic's own commands use, so
// the server decides again whether the person may. Answers the chat as the route answers it, for the page's list, or
// null for a file. A bot's name, tone or resume (manage's bot actions: the server's hireTools.js) goes back as its card
// and Settings change it, and answers null: the home's bots follow the server's news. A preference change Mercbot made
// (manage's set_preferences) lives on the person's device: its Undo puts back what the page had, which the page kept
// (preferencesFromLine.js), and answers null.

/** Said when a folder a bot made has had something put in it since: Undo leaves it, rather than delete what's in it. */
export const FOLDER_IN_USE = "Something has been put in that folder since, so it stays.";

/**
 * The Undo a bot's change line shows this person (roomTools.js): a shared change's to everyone in the room; a personal
 * one's (pin, mute, put away, mark read: `op` "place", which changes whoever runs it) to the person it was made for alone.
 * @param {{ body: { undo?: { op: string }, forUserId?: string } }} message
 * @param {string} me
 */
export function undoShownTo(message, me) {
  const { undo, forUserId } = message.body;
  if (!undo) return null;
  if (undo.op === "place" && String(forUserId || "") !== String(me)) return null;
  return undo;
}

/**
 * @param {{ op: string, chatId?: string | null, botId?: string | null, changes?: object, title?: string, on?: boolean,
 *   path?: string, from?: string, to?: string, lineId?: string, name?: string, tone?: string }} undo
 * @param {{ chats?: typeof chatsApi, files?: typeof filesApi, bots?: Pick<typeof botsApi, "update" | "archiveBot">,
 *   preferences?: { undo: (lineId: string) => Promise<void> | void } | null }} [apis]
 *   the routes (the page's own unless given), and the page's preference lines
 * @returns {Promise<{ chat?: object } | null>}
 */
export async function undoBotChange(undo, { chats = chatsApi, files = filesApi, bots = botsApi, preferences = null } = {}) {
  const chatId = undo.chatId == null ? null : String(undo.chatId);
  switch (undo.op) {
    case "place":
      return chats.changePlace(chatId, undo.changes);
    case "rename":
      return chats.rename(chatId, undo.title);
    case "joinIn":
      return chats.setJoinIn(chatId, undo.on);
    case "addBot":
      return chats.addBot(chatId, undo.botId);
    case "leader":
      return chats.chooseLeader(chatId, undo.botId);
    case "moveFile":
      await files.move(undo.botId, undo.from, undo.to, chatId);
      return null;
    case "removeFolder": {
      const listed = await files.list(undo.botId, undo.path, chatId);
      if (listed.entries?.length) throw Object.assign(new Error(FOLDER_IN_USE), { folderInUse: true });
      await files.remove(undo.botId, undo.path, chatId);
      return null;
    }
    // A bot renamed, its tone changed ("home": following the home's again) or brought back from its archive.
    case "renameBot":
      await bots.update(String(undo.botId), { name: undo.name });
      return null;
    case "botTone":
      await bots.update(String(undo.botId), { tone: undo.tone });
      return null;
    case "archiveBot":
      await bots.archiveBot(String(undo.botId));
      return null;
    case "preferences":
      if (!preferences) break;
      await preferences.undo(undo.lineId);
      return null;
    default:
      break;
  }
  throw new Error("That can't be undone here.");
}
