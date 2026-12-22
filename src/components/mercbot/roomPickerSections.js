import { byActivity, byName, isRoom } from "./chatDirectory.js";
import { chatRights } from "./chatMenus.js";
import { chatTitle } from "./chatView.js";

// Go to a room's sections (amazing mode, D-322; MercbotRoomPicker.vue): every place the person can go from the card, as
// Classic's sidebar knows them (chatDirectory.js buildSidebarModel), so nothing Classic reaches is out of reach here.
// Pure, so which place goes where is tested once.

/** Past this many places, the card shows a search field that finds them by name. */
export const SEARCH_ABOVE = 12;

/**
 * The card's sections, in order, each { key, title, places, group? }, those with no place left out. A place is { id,
 * kind: "room" | "bot" | "person", title, go, chat?, bot?, restore?, dropIn? }: `go` the id the shell opens (a chat's,
 * "bot:<id>", "person:<id>"), or "" for a bot on holiday with no chat to open; `restore` what brings it back, "show"
 * (Show again), "unarchiveChat" or "unarchiveBot", when the person may; `dropIn` a public room the person isn't in.
 * - favourites: the rooms, dens and quiet corners the person pinned (Classic's pins), in their pins' order, first; the
 *   everyone chat, pinned for everyone, isn't one of theirs, and stays first in the rooms;
 * - group:<id>: the person's other rooms in each of their groups (Classic's sidebar sections, `sections`, in their
 *   order), titled with its name, `group` the section;
 * - rooms: the person's other rooms in use, neither put away nor archived ("Other rooms" beside groups); the everyone
 *   chat first, then by last activity;
 * - drop-in: the home's public rooms the person isn't in (the sidebar's faded ones);
 * - bots: the home's bots at work, each its den (the person's direct chat with it, made on the way when there's none);
 * - corners: the home's people, each a quiet corner with the person (their chat together, or one made on the way);
 * - hidden: rooms the person put away, each with Show again;
 * - attic: archived rooms, each restored by whoever may (chatRights' unarchive): those read into `chats`, and those the
 *   server found for a search (`archivedFound`, its archived chats named so) beyond the pages read;
 * - holiday: archived bots, each resumed by its maker or the home's owners and admins (the bot's canArchive).
 * The open chat is in none. `query` keeps the places whose name holds it (any case). `count` is every place before the
 * search, and `searchable` whether there are more than SEARCH_ABOVE.
 * @param {{ chats?: object[], publicRooms?: object[], bots?: object[], people?: object[], me?: string,
 *   openId?: string, manages?: boolean, query?: string, archivedFound?: object[] }} input
 */
export function roomPickerSections({
  chats = [], publicRooms = [], bots = [], people = [], sections: groupsRead = [], me = "", openId = "", manages = false, query = "",
  archivedFound = []
}) {
  const open = String(openId || "");
  const notOpen = (chat) => String(chat.id) !== open;
  const mine = chats.filter((chat) => !chat.visiting);
  const live = mine.filter((chat) => !chat.archivedAt);
  const room = (chat, restore = null) => ({ id: String(chat.id), kind: "room", title: chatTitle(chat, me), go: String(chat.id), chat, restore });

  const rooms = live.filter((chat) => isRoom(chat) && !chat.hidden && notOpen(chat))
    .sort((a, b) => Number(Boolean(b.everyone)) - Number(Boolean(a.everyone))
      || Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
      || (a.pinned && b.pinned ? (a.pinPosition ?? 0) - (b.pinPosition ?? 0) : 0)
      || byActivity(a, b))
    .map((chat) => room(chat));
  const mineIds = new Set(mine.map((chat) => String(chat.id)));
  const dropIn = publicRooms.filter((chat) => !mineIds.has(String(chat.id)) && !chat.archivedAt && isRoom(chat) && notOpen(chat))
    .sort(byActivity).map((chat) => ({ ...room(chat), dropIn: true }));

  const withBot = new Map(live.filter((chat) => chat.directBotId).map((chat) => [String(chat.directBotId), chat]));
  const den = (bot) => withBot.get(String(bot.id));
  const botsAtWork = bots.filter((bot) => !bot.archivedAt && !(den(bot) && !notOpen(den(bot))))
    .sort((a, b) => Number(Boolean(b.isMain)) - Number(Boolean(a.isMain)) || byName(a, b))
    .map((bot) => ({ id: `bot:${bot.id}`, kind: "bot", title: bot.name, go: den(bot) ? String(den(bot).id) : `bot:${bot.id}`, chat: den(bot) || null, bot, restore: null }));

  const withPerson = new Map(live.filter((chat) => chat.directPerson).map((chat) => [String(chat.directPerson.userId), chat]));
  const corner = (person) => withPerson.get(String(person.id));
  const corners = people.filter((person) => String(person.id) !== String(me) && !(corner(person) && !notOpen(corner(person))))
    .sort((a, b) => Number(Boolean(corner(b))) - Number(Boolean(corner(a)))
      || (corner(a) && corner(b) ? byActivity(corner(a), corner(b)) : 0)
      || byName(a, b))
    .map((person) => ({
      id: `person:${person.id}`,
      kind: "person",
      title: person.name,
      go: corner(person) ? String(corner(person).id) : `person:${person.id}`,
      chat: corner(person) || null,
      restore: null
    }));

  const hidden = live.filter((chat) => chat.hidden && isRoom(chat) && notOpen(chat)).sort(byActivity).map((chat) => room(chat, "show"));
  // A chat found on the server that the page has as well is the page's: it may have come out of the attic since.
  const read = new Set(chats.map((chat) => String(chat.id)));
  const found = archivedFound.filter((chat) => !read.has(String(chat.id)));
  const attic = [...mine, ...found].filter((chat) => chat.archivedAt && isRoom(chat) && notOpen(chat))
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt) || Number(b.id) - Number(a.id))
    .map((chat) => room(chat, chatRights(chat, { me, manages }).unarchive ? "unarchiveChat" : null));
  const holiday = bots.filter((bot) => bot.archivedAt).sort(byName)
    .map((bot) => ({ id: `bot:${bot.id}`, kind: "bot", title: bot.name, go: den(bot) ? String(den(bot).id) : "", bot, restore: bot.canArchive ? "unarchiveBot" : null }));

  // Favourites come out of the sections they'd be in, and grouped rooms out of the rest.
  const favourite = (place) => Boolean(place.chat?.pinned && !place.chat.everyone);
  const favourites = [...rooms, ...botsAtWork, ...corners].filter(favourite)
    .sort((a, b) => (a.chat.pinPosition ?? 0) - (b.chat.pinPosition ?? 0));
  const unstarred = (places) => places.filter((place) => !favourite(place));
  const groups = groupsRead.map((group) => ({
    key: `group:${group.id}`,
    title: group.name,
    group,
    places: unstarred(rooms).filter((place) => String(place.chat.sectionId ?? "") === String(group.id))
  }));
  const grouped = new Set(groups.flatMap((group) => group.places.map((place) => place.id)));
  const others = unstarred(rooms).filter((place) => !grouped.has(place.id));

  const all = [
    { key: "favourites", title: "Favourites", places: favourites },
    ...groups,
    { key: "rooms", title: grouped.size ? "Other rooms" : "Your rooms", places: others },
    { key: "drop-in", title: "Rooms you can drop into", places: dropIn },
    { key: "bots", title: "Your bots", places: unstarred(botsAtWork) },
    { key: "corners", title: "Quiet corners", places: unstarred(corners) },
    { key: "hidden", title: "Put away", places: hidden },
    { key: "attic", title: "The attic", places: attic },
    { key: "holiday", title: "Bots on holiday", places: holiday }
  ];
  const count = all.reduce((total, section) => total + section.places.length, 0);
  const wanted = String(query || "").trim().toLocaleLowerCase();
  const sections = all
    .map((section) => (wanted ? { ...section, places: section.places.filter((place) => place.title.toLocaleLowerCase().includes(wanted)) } : section))
    .filter((section) => section.places.length);
  return { sections, count, searchable: count > SEARCH_ABOVE };
}

/**
 * A tile's menu in Go to a room (long-press, right-click or its More): what arranges the place, each item { title, icon,
 * command } with `command` one of the sidebar's own ({ name, args }, useSidebarCommands.js), or { divider: true }. A
 * place of the person's in use (a room, a den or a quiet corner with its chat) has: Add to / Take out of favourites
 * (pin, unpin; never for the everyone chat, pinned for everyone), Mark as read or unread, Mute or Unmute; a room also
 * Move to each group it isn't in, Take out of the one it's in, New group (a section made holding it, as Classic's
 * "Move to new section"), and Put away (hide). Anything else (a room to drop into, one put away, archived, a bot with no
 * den yet) has none: [].
 * @param {object} place a place of roomPickerSections
 * @param {{ sections?: Array<{ id: string, name: string }>, me?: string, manages?: boolean }} who
 */
export function roomTileMenu(place, { sections = [], me = "", manages = false } = {}) {
  const chat = place?.chat;
  if (!chat || place.dropIn || chat.visiting || chat.archivedAt || chat.hidden || place.restore) return [];
  const chatId = chat.id;
  const item = (title, icon, name, args = {}) => ({ title, icon, command: { name, args: { chatId, ...args } } });
  const star = chatRights(chat, { me, manages }).unpin
    ? [chat.pinned ? item("Take out of favourites", "$keepOff", "unpin") : item("Add to favourites", "$star", "pin")]
    : [];
  const read = chat.unread ? item("Mark as read", "$drafts", "markRead") : item("Mark as unread", "$markEmailUnread", "markUnread");
  const mute = chat.muted ? item("Unmute", "$notifications", "unmute") : item("Mute", "$notificationsOff", "mute");
  if (place.kind !== "room") return [...star, read, mute];
  const inGroup = sections.find((group) => String(group.id) === String(chat.sectionId ?? ""));
  return [
    ...star,
    read,
    mute,
    { divider: true },
    ...sections.filter((group) => group !== inGroup).map((group) => item(`Move to ${group.name}`, "$driveFileMove", "moveChat", { sectionId: group.id })),
    ...(inGroup ? [item(`Take out of ${inGroup.name}`, "$driveFileMove", "moveChat", { sectionId: null })] : []),
    item("New group", "$createNewFolder", "createSection"),
    { divider: true },
    item("Put away", "$visibilityOff", "hide")
  ];
}
