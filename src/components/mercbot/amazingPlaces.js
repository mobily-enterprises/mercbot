import { isRoom } from "./chatDirectory.js";

// Amazing mode's places (D-322; the plan's 3.14): every chat open is one kind of place. The person's own chat with the
// home's main bot, Mercbot, is home; a room is a place of its own; a one-to-one chat with another bot is that bot's den,
// the bot big above it as Mercbot is in his; a chat of two people is a quiet corner, Mercbot waiting outside its door.
// Anything else (an app's chat) has no place of its own, and Mercbot's chat opens in its stead.

/**
 * Which place a chat is: "own" (the person's chat with the main bot), "den" (with another bot), "quiet" (with another
 * person), "room", or "" for none (no chat, or one with no place of its own).
 * @param {object | null} chat a chat as the list has it
 * @param {string | number | null} mainBotId the home's main bot
 */
export function placeOf(chat, mainBotId) {
  if (!chat) return "";
  if (chat.directBotId) return String(chat.directBotId) === String(mainBotId ?? "") ? "own" : "den";
  if (chat.directPerson) return "quiet";
  return isRoom(chat) ? "room" : "";
}

/**
 * Whether Mercbot's own chat opens by itself in place of the chat shown: when the person didn't choose one (the address
 * names none), or the chat shown is no place (an app's chat). A room, a den or a quiet corner the person went to stays.
 * @param {{ chat: object | null, addressed: boolean, mainBotId: string | number | null }} where
 */
export function leavesForOwnChat({ chat, addressed, mainBotId }) {
  const place = placeOf(chat, mainBotId);
  if (place === "own") return false;
  return !addressed || !place;
}

/** The person's own chat with the main bot among their chats, or null. */
export const ownChatOf = (chats, mainBotId) => (chats || []).find((chat) => placeOf(chat, mainBotId) === "own") || null;

/**
 * The chat shown when the address names none: in amazing mode Mercbot's own chat, or none until it's there (made on the
 * home's first open); never the list's first, which Classic shows, since opening a chat marks its news read and what
 * waited there would leave While you were away, its call and its door's mark before Mercbot's chat replaced it.
 * @param {{ amazing: boolean, chats: object[], mainBotId: string | number | null, firstInList: string }} where
 * @returns {string} the chat's id, or "" for none
 */
export function unnamedChatShown({ amazing, chats, mainBotId, firstInList }) {
  if (!amazing) return firstInList;
  return ownChatOf(chats, mainBotId)?.id || "";
}

/**
 * Everyone has a chat with Mercbot (G-3): someone added to a home before their first visit has none, so it's made the
 * first time it's wanted, through the bot's [Message] path (`make`, made once on the server too). Asked again while it's
 * being made, the same answer: one request, however often the list changes meanwhile.
 * @param {(mainBotId: string) => Promise<object>} make answers the chat made (or found) by the server
 * @returns {(chats: object[], mainBotId: string | number) => Promise<object>}
 */
export function ownChatMaker(make) {
  let making = null;
  return async (chats, mainBotId) => {
    const own = ownChatOf(chats, mainBotId);
    if (own) return own;
    making ||= Promise.resolve(make(String(mainBotId))).finally(() => { making = null; });
    return making;
  };
}
