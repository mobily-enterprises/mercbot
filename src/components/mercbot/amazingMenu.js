import { primaryActionOf } from "./tappables.js";

// Amazing mode's one menu (D-322; plan item 6), opened by tapping Mercbot (or its ☰ backup): a few big drawn tiles of
// what the person can do where they are. Its tiles are the place's drawn things' own actions, as tappables.js defines
// them (the door back to Mercbot, the "+" to invite, the sign's card, the cabinet's files, the computer, the clock's
// tasks, the notice board, the lamp's mute: every thing a room draws, plan item 29), so a tile and a tap on the thing
// do the same, through the shell's one dispatcher, and the menu's few of its own (another room, start one, settings).
// Classic and the invitations are the pocket's (MercbotPocket.vue, plan item 16), in the same menu, as its switch and
// its envelopes.
// At most six show (P3, plan-review's tile budget); the rest wait under Everything else…, which ends with Find anything.

/** The most tiles a place's menu shows before Everything else…. */
export const MENU_TILES_MAX = 6;
/** On how many of Mercbot's first appearances on a device he says "tap me". */
export const TAP_HINTS = 3;
/** What he says then. */
export const TAP_HINT_LINE = "Tap me whenever you need something";

/** Whether Mercbot says "tap me" this time, having said it `shown` times on this device. */
export const tapHintDue = (shown) => shown < TAP_HINTS;

const thing = (kind) => Object.freeze({ thing: kind });

// Each place's tiles, most used first: a drawn thing (its primary action where the person is) or one of the menu's own.
const PLACES = Object.freeze({
  own: ["rooms", "room", "connect", "setup", "settings", "find", "search"],
  room: [
    thing("door"), thing("plus"), thing("sign"), thing("cabinet"), thing("screen"), "leave",
    "rooms", thing("clock"), thing("board"), thing("lamp"), "find", "settings", "search"
  ],
  den: [thing("door"), thing("sign"), "rooms", thing("lamp"), "find", "settings", "search"],
  quiet: [thing("door"), thing("sign"), thing("lamp"), "rooms", "find", "settings", "search"]
});

// Each tile's name, by its action's id.
const TITLES = Object.freeze({
  own: ({ guideName }) => `Back to ${guideName}`,
  thisroom: ({ place, cardOf }) => (place === "room" ? "This room" : `${cardOf}'s card`),
  invite: () => "Invite someone",
  files: () => "Files",
  watch: () => "Computer",
  tasks: () => "Recurring tasks",
  pinned: () => "Notice board",
  mute: () => "Mute",
  unmute: () => "Unmute",
  leave: () => "Leave this room",
  rooms: ({ place }) => (place === "own" ? "Go to a room" : "Another room"),
  room: () => "Start a room",
  connect: () => "Connect an account",
  setup: () => "Add apps and bots",
  settings: () => "Settings",
  find: () => "Find in this chat",
  search: () => "Find anything"
});

// The menu's own tiles shown only while true.
const SHOWN = Object.freeze({
  leave: ({ canLeave }) => canLeave,
  // The setup cards again (plan item 13: Pick apps, Pick your crew), for whoever runs the home, where they're on.
  setup: ({ setup }) => setup
});

/**
 * The menu where the person is: `{ tiles, more }`, at most MENU_TILES_MAX tiles and the rest, each `{ id, thing, title }`:
 * its action's id (the shell's dispatcher runs it, as a tap on the thing does), the drawn thing it is ("" for the
 * menu's own) and its name.
 * @param {{
 *   place: "own" | "room" | "den" | "quiet" | "",
 *   chat?: object | null, title?: string, guideName?: string,
 *   rights?: object, canLeave?: boolean, cardOf?: string, setup?: boolean
 * }} where `rights` as chatMenus.js's chatRights gives them; `cardOf` the den's bot or quiet corner's person; `setup`
 *   whether Add apps and bots shows (the person runs the home, and the setup cards are on: extensions.js `amazingSetup`)
 */
export function placeMenu({ place, chat = null, title = "", guideName = "Mercbot", rights = {}, canLeave = false, cardOf = "", setup = false }) {
  const context = { place, guideName, canLeave, cardOf, setup };
  const there = { chat, title, guideName };
  const all = (PLACES[place] || []).flatMap((entry) => {
    if (typeof entry === "object") {
      const id = primaryActionOf(entry.thing, there, rights);
      return id ? [{ id, thing: entry.thing }] : [];
    }
    return !SHOWN[entry] || SHOWN[entry](context) ? [{ id: entry, thing: "" }] : [];
  }).map((tile) => ({ ...tile, title: TITLES[tile.id](context) }));
  return { tiles: all.slice(0, MENU_TILES_MAX), more: all.slice(MENU_TILES_MAX) };
}
