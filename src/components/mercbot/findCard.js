import { paletteEntries } from "./paletteEntries.js";

// The Find card (amazing mode, plan item 39, design P12): the fallback for someone who knows a name ("the Acme invoice",
// "Calendar app", "Penny"). It finds what the search palette finds (paletteEntries.js, its sources and its ranking) among
// the home's places alone, rooms, apps, files and people and bots, and shows them grouped by kind, each drawn as the
// place it is; before anything is typed, the person's recent places. Commands, routines and messages are the palette's,
// and Mercbot's to ask.

/** The most places of one kind it shows. */
export const FIND_PER_GROUP = 6;

/** Its groups, in order, and the palette's kinds each holds; `ranked` mixes its kinds by how well each name matches. */
const GROUPS = Object.freeze([
  { id: "rooms", title: "Rooms", kinds: ["chat"] },
  { id: "apps", title: "Apps", kinds: ["botApp", "app"] },
  { id: "files", title: "Files", kinds: ["file"] },
  { id: "people", title: "People and bots", kinds: ["bot", "person"], ranked: true }
]);

/**
 * The Find card's groups for `query`: `[{ id, title, entries }]`, each entry a palette row (paletteEntries.js), at most
 * FIND_PER_GROUP of a kind, a group with none left out. Before anything is typed, one group of recent places: the chats
 * the palette lists first (unread, pinned, then latest), none put away or only visited.
 * @param {{
 *   query: string,
 *   me: string,
 *   chats: Array<import("../../types.js").Chat>,
 *   publicRooms?: Array<import("../../types.js").Chat>,
 *   bots?: Array<Record<string, any>>,
 *   people?: Array<{ id: string, name: string, roleLabel: string }>,
 *   apps?: Array<import("../../types.js").Plugin>,
 *   botApps?: Array<{ id: string, slug: string, name: string }>,
 *   files?: Array<Record<string, any>>
 * }} state `chats` the person's (a public room visited without joining left out here) and the archived ones searched
 */
export function findGroups({ query, me, chats, publicRooms = [], bots = [], people = [], apps = [], botApps = [], files = [] }) {
  const needle = String(query || "").trim().toLowerCase();
  const own = chats.filter((chat) => !chat.visiting);
  const entries = paletteEntries({
    needle,
    me,
    chats: own,
    publicRooms: publicRooms.filter((room) => !own.some((chat) => String(chat.id) === String(room.id))),
    bots: bots.filter((bot) => !bot.archivedAt),
    people,
    commands: [],
    apps,
    botApps,
    routines: [],
    files,
    messages: []
  });
  if (!needle) return [{ id: "recent", title: "Recent places", entries: entries.filter((entry) => entry.kind === "chat").slice(0, FIND_PER_GROUP) }];
  return GROUPS.map(({ id, title, kinds, ranked }) => {
    const found = entries.filter((entry) => kinds.includes(entry.kind));
    if (ranked) found.sort((a, b) => a.score - b.score);
    return { id, title, entries: found.slice(0, FIND_PER_GROUP) };
  }).filter((group) => group.entries.length);
}

/**
 * How a found place is drawn: "scene" a room's scene in small, "quiet" a corner with a person, "den" a bot's own chat
 * (its face), "botApp" one of the home's apps (its bubble), "app" an app it connects (its logo), "file" its kind's icon,
 * "bot" a bot's figure, "person" a person's.
 * @param {{ kind: string, chat?: object }} entry a row of findGroups
 */
export function placeLook(entry) {
  if (entry.kind !== "chat") return entry.kind;
  if (entry.chat.directBotId) return "den";
  return entry.chat.directPerson ? "quiet" : "scene";
}

/** What Ask Mercbot starts the composer with when nothing matches: "Find" and what was typed. */
export const askLine = (query) => `Find ${String(query || "").trim()}`;
