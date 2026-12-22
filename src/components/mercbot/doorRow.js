import { byActivity } from "./chatDirectory.js";
import { chatTitle, directBotOf } from "./chatView.js";
import { placeOf } from "./amazingPlaces.js";
import { sceneOfChat } from "./roomScenes.js";
import { WAITING, waitingMark } from "./waitingMarks.js";

// Doors under Mercbot (amazing mode, P19, plan item 11): in his own chat, the three places the person most likely wants
// next, as small doors, then All rooms; going in is one tap. Which three, in what order, comes from the one waiting
// model (waitingMarks.js): a room calling first, then a card waiting for the person, a mention, unread, then the most
// recent. Each door says its name and its marks in words too (plan item 18), and a studio (the scene most rooms get) is
// tinted from its id, so three studios side by side still differ. Pure, so the rules are tested once;
// MercbotDoorRow.vue draws them.

/** The key the shell provides its doors under: `{ on, doors }`, `doors` every door best first (doorsFor), a ref. */
export const DOORS_KEY = Symbol("mercbot.doors");
/**
 * No doors, where the shell provides none (a header drawn on its own).
 * @type {{ on: boolean, doors: { readonly value: ReturnType<typeof doorsFor> } }}
 */
export const NO_DOORS = Object.freeze({ on: false, doors: Object.freeze({ value: [] }) });

/** How many doors stand before All rooms. */
export const DOORS_SHOWN = 3;
/** How long after the last touch the doors may move again, in ms: never under the person's thumb. */
export const STILL_AFTER_MS = 1500;
/** How long the room left stays parked as a return door, in ms. */
export const RETURN_DOOR_MS = 30000;
/**
 * A studio's tints, as turns of its hue in degrees: the drawing's own light and dark stay, so its contrast does in light
 * and dark themes; 0 is the drawing as it is.
 */
export const DOOR_TINTS = Object.freeze([0, 40, 95, 150, 210, 290]);

/** A studio's tint, from its room's id: the same room always the same, neighbours likely not. */
export function doorTint(chatId) {
  let hash = 0;
  for (const char of String(chatId)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return DOOR_TINTS[hash % DOOR_TINTS.length];
}

/** Whether a room's entry calls the person now: news that calls, not yet answered, dismissed or seen. */
export const callingNow = (entry) => Boolean(entry?.callable) && (entry.state === WAITING.NEW || entry.state === WAITING.CALLED);

/**
 * A door's place in the order: calling, a card waiting, a bot working for the person there (its ring, plan item 25), a
 * mention, unread, then nothing (by recency).
 */
function rankOf(entry, working) {
  if (callingNow(entry)) return 0;
  if (entry?.waitingCards > 0) return 1;
  if (working) return 1.5;
  if (!entry || entry.state === WAITING.SEEN) return 4;
  if (entry.mentions > 0) return 2;
  return entry.unread ? 3 : 4;
}

/**
 * A room's marks in words, as a door, a bubble or a call says them after its name: "calling you", "2 mentions",
 * "waiting for you", "unread"; none once it's seen (a card still waiting excepted).
 * @param {object | null | undefined} entry the room's waiting entry (waitingMarks.js)
 */
export function markWords(entry) {
  if (!entry) return [];
  const seen = entry.state === WAITING.SEEN;
  const words = [];
  if (callingNow(entry)) words.push("calling you");
  if (!seen && entry.mentions > 0) words.push(entry.mentions === 1 ? "1 mention" : `${entry.mentions} mentions`);
  if (entry.waitingCards > 0) words.push("waiting for you");
  if (!seen && !entry.mentions && entry.unread) words.push("unread");
  return words;
}

/**
 * A door's name as a screen reader says it: "Launch party, 2 mentions, waiting for you"; a room where a bot works for
 * the person says so ("Workshop, working for you").
 */
export const doorName = (title, entry, working = false) => [title, ...(working ? ["working for you"] : []), ...markWords(entry)].join(", ");

/**
 * Every door the person could see, best first (the row shows the first DOORS_SHOWN): the rooms, quiet corners and dens
 * they're in, never Mercbot's own chat, the one open, an archived one or one put away. Each `{ id, title, name, scene,
 * bot, mark, tint, calling }`: `scene` the place's picture ("" for a den, drawn as its bot, `bot`), `mark` the waiting
 * model's ("card", "mention", "unread" or ""), `name` the title with its marks in words. `working` names the chats where a
 * bot works for the person (useWorkLight.js), whose doors come before mentions and wear a ring.
 * @param {{ chats: Array<object>, marks?: Record<string, object>, me: string, mainBotId?: string | number | null, openId?: string,
 *   working?: Record<string, boolean> }} input
 */
export function doorsFor({ chats, marks = {}, me, mainBotId = null, openId = "", working = {} }) {
  // Until the home's main bot is known his own chat can't be told from a den (a chat with another bot): no doors yet, so
  // no door to his own chat, and none before he shows.
  if (mainBotId == null || mainBotId === "") return [];
  return (chats || [])
    .filter((chat) => !chat.visiting && !chat.archivedAt && !chat.hidden && String(chat.id) !== String(openId)
      && ["room", "quiet", "den"].includes(placeOf(chat, mainBotId)))
    .map((chat) => ({ chat, entry: marks[String(chat.id)] || null, busy: Boolean(working[String(chat.id)]) }))
    .sort((a, b) => rankOf(a.entry, a.busy) - rankOf(b.entry, b.busy) || byActivity(a.chat, b.chat))
    .map(({ chat, entry, busy }) => {
      const title = chatTitle(chat, me);
      const den = placeOf(chat, mainBotId) === "den";
      const scene = den ? "" : sceneOfChat(chat, title);
      return {
        id: String(chat.id),
        title,
        name: doorName(title, entry, busy),
        scene,
        bot: den ? directBotOf(chat) : null,
        mark: waitingMark(entry),
        tint: scene === "studio" ? doorTint(chat.id) : 0,
        calling: callingNow(entry)
      };
    });
}

/**
 * The doors to show while the order is held still (`kept`, the ids shown when the person's thumb arrived, or null when
 * it isn't): each kept door where it was, with what it says now; one gone (left, archived, opened) gives its spot to the
 * best door not shown. Never more than `count`.
 * @param {Array<{ id: string }>} doors every door, best first (doorsFor)
 * @param {string[] | null} kept
 * @param {number} [count]
 */
export function keptOrder(doors, kept, count = DOORS_SHOWN) {
  if (!kept) return doors.slice(0, count);
  const byId = new Map(doors.map((door) => [door.id, door]));
  const rest = doors.filter((door) => !kept.includes(door.id));
  return kept.map((id) => byId.get(id) || rest.shift()).filter(Boolean).slice(0, count);
}

/**
 * The return door after a move: the room left, `{ id, title }`, when the person went from one room straight to another;
 * null otherwise (into or out of Mercbot's chat, whose door is the cloud at the top-left, or the same room again).
 * @param {{ id: string, title: string } | null} left
 * @param {{ id: string } | null} now
 */
export function returnDoorAfter(left, now) {
  if (!left || !now || String(left.id) === String(now.id)) return null;
  return { id: String(left.id), title: left.title };
}
