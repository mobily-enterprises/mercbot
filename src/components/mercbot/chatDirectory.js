// The sidebar's arrangement (D-112, plan 4.1, D-135, D-207): the person's pinned chats with people and bots, then Rooms
// (the home's everyone chat first, then the pinned rooms), People and Bots. Pure, so the layout rules are testable.
export const byActivity = (a, b) => (b.lastActivityAt || "").localeCompare(a.lastActivityAt || "") || Number(b.id) - Number(a.id);
export const byName = (a, b) => String(a.name || "").localeCompare(String(b.name || ""));

// People and Bots show every entry up to this many; past it, an entry goes under "N more" only when it was added (a
// person joined, a bot made) and last talked with more than RECENT_MS ago, so a new bot or person always shows.
const ALL_SHOWN = 7;
const RECENT_MS = 14 * 24 * 60 * 60 * 1000;
// Unjoined public rooms show at once when there are this many or fewer; more go under "N more public rooms".
const FADED_SHOWN = 3;

/** Whether a row or an entry needs the person, so it shows even folded: unread, mentioning them, or the one open. */
const needsYou = (item, openId) => item.unread || item.mentioned || item.id === openId;

/**
 * A chat as the server answers it (ChatView), with the person's own place in it brought up to the row, and the
 * latest message's preview, as the sidebar reads them. A public room the person reads without being in it has no
 * place: it's `visiting`, listed faded. The home's everyone chat is pinned for everyone in it, with no pin position of
 * its own (O9): `pinned` says so for every pinned chat.
 * @param {object} view
 */
export function toChatRow(view) {
  const place = view.place || {};
  return {
    ...view,
    directPerson: view.directPerson ?? null,
    visiting: !view.place,
    pinPosition: place.pinPosition ?? null,
    pinned: Boolean(view.everyone) || (place.pinPosition ?? null) !== null,
    sectionId: place.sectionId ?? null,
    hidden: Boolean(place.hidden),
    unread: Boolean(place.unread),
    // Someone's message there mentions the person, unread since (D-114): the row's "@".
    mentioned: Boolean(place.mentioned),
    muted: Boolean(place.muted),
    readUpTo: place.readUpTo ?? null,
    preview: view.latest?.preview || ""
  };
}

/**
 * A room: a chat that is neither a person's chat with a bot nor a chat between two people, nor a person's own chat with
 * an app's bot (D-147), which is the app's, in the Apps section.
 */
export const isRoom = (chat) => !chat.directBotId && !chat.directPerson && !chat.botAppId;

/**
 * The public rooms the person isn't in (chatsApi.publicRooms) once one chat's news is read: `chat` as the server
 * answers it now, or null when it's gone. It is listed while it's a public room, not archived, that the person has no
 * place in (the server's own rule, publicRoomRepository.js), where it was or first; otherwise it's taken out. So a
 * chat's news changes this one row instead of reading every page of the home's public rooms again.
 * @param {Array<import("../../types.js").Chat>} rooms
 * @param {string} chatId
 * @param {object | null} chat
 */
export function withFadedRoom(rooms, chatId, chat) {
  const id = String(chatId);
  const faded = Boolean(chat) && chat.kind === "public" && !chat.archivedAt && !chat.directBotId && !chat.directPerson && !chat.place;
  if (!faded) return rooms.filter((room) => room.id !== id);
  const row = toChatRow(chat);
  return rooms.some((room) => room.id === id) ? rooms.map((room) => (room.id === id ? row : room)) : [row, ...rooms];
}

/**
 * People or Bots: each entry is { id, entry: "person" | "bot", person | bot, templateName, templateLine, addedAt, chat,
 * unread, mentioned }, where `chat` is the person's direct chat with them (null until made), `id` is that chat's id,
 * else "person:<id>" or "bot:<id>", which the shell opens, and `addedAt` when the bot was made (null for a person:
 * JSKIT's members list carries no join date, so a person is judged by their chat alone). Unfolded, up to ALL_SHOWN
 * entries are all `shown`; past that, those added or talked with in the last 14 days, the open one, the main bot and
 * any that need the person are `shown`, the rest `more`. Folded, only those that need the person or are open, the rest
 * counted.
 */
function splitEntries(entries, { folded, moreOpen, openId, now }) {
  const needs = (entry) => needsYou(entry, openId);
  const lately = (at) => Boolean(at) && now - Date.parse(at) <= RECENT_MS;
  const recent = (entry) => lately(entry.addedAt) || lately(entry.chat?.lastActivityAt);
  if (folded) {
    const shown = entries.filter(needs);
    return { shown, more: [], moreOpen: false, hiddenCount: entries.length - shown.length, count: entries.length };
  }
  const shown = entries.length <= ALL_SHOWN ? entries : entries.filter((entry) => needs(entry) || recent(entry) || entry.bot?.isMain);
  const more = entries.filter((entry) => !shown.includes(entry));
  return { shown, more, moreOpen: Boolean(moreOpen) && more.length > 0, hiddenCount: 0, count: entries.length };
}

/**
 * A bot's template as its sidebar row shows it: its tag after the bot's name, and the line its description gives on
 * hover, "" for both while it has no template (D-98, the chip's source). The library's General helper has no job to
 * name, so its "general" is left out beside the name, as in other lists (MercbotTemplateTag.vue), unless the bot has
 * additions of its own (D-240, D-242); its line on hover stays.
 * @param {{ template?: { tag: string, description: string, source?: string } | null, hasAdditions?: boolean }} bot
 */
function templateOfRow(bot) {
  const template = bot.template || null;
  if (!template) return { templateName: "", templateLine: "" };
  const unnamed = template.source === "library" && template.tag === "general" && !bot.hasAdditions;
  return { templateName: unnamed ? "" : template.tag, templateLine: `Template ${template.tag}: ${template.description}` };
}

const entryOf = (kind, member, chat) => ({
  id: chat?.id || `${kind}:${member.id}`,
  entry: kind,
  [kind]: member,
  ...(kind === "bot" ? templateOfRow(member) : { templateName: "", templateLine: "" }),
  addedAt: kind === "bot" ? member.createdAt || null : null,
  chat: chat || null,
  unread: Boolean(chat?.unread),
  mentioned: Boolean(chat?.mentioned)
});

/**
 * The sidebar's layout. Pinned tiles: the person's pinned chats with people and bots, in their pin order. Rooms: the
 * home's everyone chat first (D-135: pinned for everyone, so in no section and never among the tiles), then the rooms
 * the person pinned, in their pin order whatever their activity (D-207), then the other rooms they are in, grouped by
 * their sections, then the public rooms they aren't in, faded. `pins` is every pinned chat shown, in pin order: the
 * order a drag sends. People: the home's other people. Bots: its active
 * bots, the main one first, with the archived ones apart. Then hidden rooms, archived rooms and the visual order, which
 * follows only what's shown. An archived room is in Archived chats alone, newest archived first, whatever its pin,
 * section or hidden state, which come back when it's unarchived.
 * @param {{
 *   chats: Array<import("../../types.js").Chat>,
 *   sections: Array<import("../../types.js").ChatSection>,
 *   publicRooms?: Array<import("../../types.js").Chat>,
 *   people?: Array<{ id: string, name: string }> | null,
 *   bots?: Array<{ id: string, name: string, isMain?: boolean, createdAt?: string, archivedAt?: string | null }> | null,
 *   membersFailed?: boolean,
 *   me?: string,
 *   openId?: string,
 *   folded?: { rooms?: boolean, people?: boolean, bots?: boolean },
 *   more?: { rooms?: boolean, people?: boolean, bots?: boolean, archivedBots?: boolean },
 *   hiddenExpanded?: boolean,
 *   archivedExpanded?: boolean,
 *   archivedCount?: number | null,
 *   archivedMore?: boolean,
 *   now?: number
 * }} options `publicRooms` the public rooms the person isn't in (chatsApi.publicRooms); `openId` the chat shown;
 *   `folded` each section folded (per device and home); `more` each "N more" opened (for the visit); `archivedCount`
 *   how many archived chats the person has, read a page at a time when shown (useArchivedChats), `archivedMore` whether
 *   a page of them is still unread; `people` and `bots` null until the home's lists answer (useTeam), and
 *   `membersFailed` whether a read of them failed: `members` says "loading" until both answer, "failed" when a read
 *   failed before they did, else "ready", so People and Bots are never shown empty for a home that has them
 */
export function buildSidebarModel({
  chats: listed, sections, publicRooms, people: peopleRead, bots: botsRead, membersFailed = false, me = "", openId = "",
  folded = {}, more = {}, hiddenExpanded = false, archivedExpanded = false, archivedCount = null, archivedMore = false, now = Date.now()
}) {
  const members = peopleRead && botsRead ? "ready" : membersFailed ? "failed" : "loading";
  const people = peopleRead || [];
  const bots = botsRead || [];
  const all = listed.filter((chat) => !chat.visiting);
  const live = all.filter((chat) => !chat.archivedAt);
  const pins = live.filter((chat) => chat.pinned && !chat.hidden && !chat.everyone).sort((a, b) => a.pinPosition - b.pinPosition);
  const tiles = pins.filter((chat) => !isRoom(chat));

  // Rooms: the everyone chat, the pinned rooms, then the person's own, by section, then the faded ones. Folded, each
  // shows only while it needs the person.
  const rooms = live.filter(isRoom);
  const needs = (chat) => needsYou(chat, openId);
  const everyoneChat = rooms.find((chat) => chat.everyone && !chat.hidden);
  const everyone = everyoneChat && (!folded.rooms || needs(everyoneChat)) ? [everyoneChat] : [];
  const pinnedRooms = pins.filter(isRoom);
  const pinnedShown = folded.rooms ? pinnedRooms.filter(needs) : pinnedRooms;
  const unpinned = rooms.filter((chat) => !chat.hidden && !chat.pinned).sort(byActivity);
  const roomsShown = folded.rooms ? unpinned.filter(needs) : unpinned;
  const sectionIds = new Set(sections.map((section) => section.id));
  const groups = (sections.length
    ? [
      ...sections.map((section) => ({
        key: `section-${section.id}`,
        kind: "section",
        section,
        chats: roomsShown.filter((chat) => chat.sectionId === section.id)
      })),
      { key: "unassigned", kind: "unassigned", chats: roomsShown.filter((chat) => !sectionIds.has(chat.sectionId)) }
    ]
    : [{ key: "flat", kind: "flat", chats: roomsShown }])
    .filter((group) => !folded.rooms || group.chats.length);
  const mine = new Set(all.map((chat) => chat.id));
  const unjoined = publicRooms.filter((chat) => !mine.has(chat.id) && !chat.archivedAt && isRoom(chat)).sort(byActivity);
  const fadedOpen = unjoined.length <= FADED_SHOWN || Boolean(more.rooms);
  const faded = folded.rooms ? unjoined.filter((chat) => chat.id === openId) : fadedOpen ? unjoined : [];
  const roomCount = pinnedRooms.length + unpinned.length + unjoined.length;
  const listedCount = everyone.length + pinnedShown.length + groups.reduce((count, group) => count + group.chats.length, 0) + faded.length;
  const roomsHidden = roomCount + (everyoneChat ? 1 : 0) - listedCount;

  // People and Bots, each with the person's direct chat with them from the list already loaded.
  const withPerson = new Map(all.filter((chat) => chat.directPerson).map((chat) => [String(chat.directPerson.userId), chat]));
  const withBot = new Map(all.filter((chat) => chat.directBotId).map((chat) => [String(chat.directBotId), chat]));
  const split = (kind) => ({ folded: Boolean(folded[kind]), moreOpen: more[kind], openId, now });
  const personEntries = people.filter((person) => String(person.id) !== String(me)).sort(byName)
    .map((person) => entryOf("person", person, withPerson.get(String(person.id))));
  const botEntries = bots.filter((bot) => !bot.archivedAt)
    .sort((a, b) => Number(Boolean(b.isMain)) - Number(Boolean(a.isMain)) || byName(a, b))
    .map((bot) => entryOf("bot", bot, withBot.get(String(bot.id))));

  const hidden = live.filter((chat) => chat.hidden && isRoom(chat)).sort(byActivity);
  // Archived rooms, and the person's chats with an app's bot that the app's removal put away (D-149, D-163): still
  // theirs to read once the app is gone.
  const archived = all.filter((chat) => chat.archivedAt && (isRoom(chat) || chat.botAppId))
    .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt) || Number(b.id) - Number(a.id));
  const model = {
    members,
    pins,
    tiles,
    groups,
    rooms: { everyone, pinned: pinnedShown, faded, fadedMore: folded.rooms || fadedOpen ? 0 : unjoined.length, fadedCount: unjoined.length, hiddenCount: roomsHidden, empty: !roomCount },
    people: splitEntries(personEntries, split("people")),
    bots: {
      ...splitEntries(botEntries, split("bots")),
      archived: bots.filter((bot) => bot.archivedAt).sort(byName),
      archivedOpen: Boolean(more.archivedBots)
    },
    hidden,
    archived,
    archivedCount: archivedCount ?? archived.length,
    archivedMore,
    // The person's chats with apps' bots (D-147), newest first: the Apps section's rows, with the pinned apps.
    appChats: live.filter((chat) => chat.botAppId && !chat.hidden).sort(byActivity)
  };
  const order = [
    ...tiles,
    ...everyone,
    ...pinnedShown,
    ...groups.flatMap((group) => (group.section?.collapsed ? [] : group.chats)),
    ...faded,
    ...shownEntries(model.people),
    ...shownEntries(model.bots),
    ...(hiddenExpanded ? hidden : []),
    ...(archivedExpanded ? archived : [])
  ].map((item) => item.id);
  return { ...model, visualOrder: [...new Set(order)] };
}

/** People's or Bots' entries as the list shows them: those shown, then the "N more" ones while that's open. */
export function shownEntries(section) {
  return [...section.shown, ...(section.moreOpen ? section.more : [])];
}

// The compact rail: pinned chats with people and bots, then the rooms (the everyone chat first, then the pinned ones, and
// a collapsed section's too: the rail has no headers), people and bots as shown, with a divider between non-empty groups.
export function buildRailModel(model) {
  return [
    model.tiles,
    [...model.rooms.everyone, ...model.rooms.pinned, ...model.groups.flatMap((group) => group.chats), ...model.rooms.faded],
    shownEntries(model.people),
    shownEntries(model.bots)
  ].filter((items) => items.length);
}

export function railOrder(model) {
  return [...new Set(buildRailModel(model).flat().map((item) => item.id))];
}
