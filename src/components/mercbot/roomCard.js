import { chatRights, chatWord, leaveLabel } from "./chatMenus.js";

// The Room card (amazing mode, D-322): one card for managing the chat open (MercbotRoomCard.vue), Chat details as a card.
// What it offers is what Classic offers the same person for the same chat, from Chat details and the chat's menu
// (chatRights, chatMenuItems): nothing more, and each a command the shell already runs (useSidebarCommands.js).

/** A room's tabs: who's in it, its bots, its folder, its computer and its recurring tasks. */
export const ROOM_CARD_TABS = Object.freeze([
  { value: "people", title: "People" },
  { value: "bots", title: "Bots" },
  { value: "files", title: "Files" },
  { value: "computer", title: "Computer" },
  { value: "tasks", title: "Tasks" }
]);

/**
 * What the Room card offers for a chat. A room has its tabs; a direct chat (a den with a bot, a quiet corner with a
 * person) is that bot's or person's card instead, so it has none. Its switches are the person's own, kept with the
 * chat's place (pin, mute, put away) and whether it's read, as the chat's menu has them: only for a chat they're in,
 * Put away only for a room that isn't archived (a direct chat is never hidden), and Pin held on the everyone chat, which
 * is pinned for all. Its foot: Copy ID always, then Leave, Put in the attic (or Take out of the attic), Delete, as
 * chatRights allows; Leave, Put in the attic and Delete ask first (`ask`, chatQuestion's action).
 * @param {import("../../types.js").Chat} chat
 * @param {{ me: string, manages: boolean }} who
 */
export function roomCardParts(chat, { me, manages }) {
  const may = chatRights(chat, { me, manages });
  const direct = Boolean(chat.directBotId) || Boolean(chat.directPerson);
  const inIt = !chat.visiting;
  const archived = Boolean(chat.archivedAt);
  const chatId = chat.id;
  const toggle = (id, title, on, [onName, offName], held = false) => ({
    id, title, on, held, command: { name: on ? offName : onName, args: { chatId } }
  });
  const switches = inIt
    ? [
        toggle("pin", "Pin", Boolean(chat.pinned), ["pin", "unpin"], Boolean(chat.pinned) && !may.unpin),
        toggle("mute", "Mute", Boolean(chat.muted), ["mute", "unmute"]),
        ...(!direct && !archived ? [toggle("putAway", "Put away", Boolean(chat.hidden), ["hide", "show"])] : [])
      ]
    : [];
  const read = inIt
    ? chat.unread
      ? { id: "read", title: "Mark read", command: { name: "markRead", args: { chatId } } }
      : { id: "read", title: "Mark unread", command: { name: "markUnread", args: { chatId } } }
    : null;
  const foot = [
    { id: "copy", title: `Copy ${chatWord(chat)} ID`, command: { name: "copyId", args: { chatId } } },
    ...(may.leave && inIt ? [{ id: "leave", title: leaveLabel(chat), ask: "leave" }] : []),
    ...(may.archive && !archived ? [{ id: "archive", title: "Put in the attic", ask: "archive" }] : []),
    ...(may.unarchive && archived ? [{ id: "unarchive", title: "Take out of the attic", command: { name: "unarchiveChat", args: { chatId } } }] : []),
    ...(may.remove ? [{ id: "remove", title: `Delete ${chatWord(chat)}`, ask: "remove", danger: true }] : [])
  ];
  return {
    direct,
    tabs: direct ? [] : ROOM_CARD_TABS,
    rename: may.rename,
    // Whether its bots join in when useful (D-115): shown in a room with bots, switched by those chatRights lets.
    joinIn: !direct && (chat.bots || []).length > 0,
    joinInHeld: !may.joinIn,
    switches,
    read,
    foot
  };
}
