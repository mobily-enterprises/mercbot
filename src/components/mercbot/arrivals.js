import { watch } from "vue";
import { morphFrom, takeRect } from "./morph.js";

// New things arrive into their place (amazing mode, P21, plan item 13): a new room's door into the door row, someone
// new stepping into a room's cast, a new app's bubble into the bubbles. Only what is new while the page watches arrives:
// what's there as a list is first drawn (a page opening, a room entered) is simply there. It travels from where it came
// from when that was noted (morph.js rememberRect, under its own key: the card that made it, Mercbot who brought it),
// else it steps in from just below its place, fading in; under reduced motion it fades (morphFrom). One-off transforms,
// nothing drawn again.

/**
 * The ids in `now` that weren't in `before`, in `now`'s order; none when `before` is null (the list drawn for the first
 * time: nothing arrives, it's just there).
 * @param {Iterable<string> | null} before
 * @param {Iterable<string>} now
 */
export function arrivedIds(before, now) {
  if (!before) return [];
  const known = new Set([...before].map(String));
  return [...new Set([...now].map(String))].filter((id) => !known.has(id));
}

/**
 * Where something with no known origin steps in from: a little smaller, just below its place, so it rises into it.
 * @param {{ left: number, top: number, width: number, height: number }} rect its place
 */
export function stepInRect(rect) {
  const width = rect.width * 0.6;
  const height = rect.height * 0.6;
  return { left: rect.left + (rect.width - width) / 2, top: rect.top + rect.height * 0.5, width, height };
}

/**
 * Plays one arrival on `element`, from `from` (a rect noted where it came from) or stepping in. Answers the move, or
 * null where it doesn't play (not on the page, a hidden tab).
 * @param {Element | null | undefined} element
 * @param {{ left: number, top: number, width: number, height: number } | null} [from]
 */
export function arrive(element, from = null) {
  if (!element) return null;
  const start = from || stepInRect(element.getBoundingClientRect());
  return morphFrom(start, element, { kind: from ? "place" : "small", fade: true });
}

/**
 * Watches a list for what arrives in it, and plays each arrival once it's drawn. `ids()` is the list's ids now, or null
 * while it isn't known yet (still loading: nothing arrives then); `elementOf(id)` the drawn element; `keyOf(id)` the
 * rememberRect key it may have come from ("" for none); `scope()` what the list belongs to (the room open), whose change
 * starts it again, so entering another room isn't its cast arriving. Answers the watch's stop.
 * @param {{ ids: () => Iterable<string> | null, elementOf: (id: string) => Element | null | undefined,
 *   keyOf?: (id: string) => string, scope?: () => unknown }} list
 */
export function watchArrivals({ ids, elementOf, keyOf = () => "", scope = () => "" }) {
  let known = null;
  let scoped;
  return watch(() => {
    const now = ids();
    return { at: scope(), now: now ? [...now].map(String) : null };
  }, ({ at, now }) => {
    if (at !== scoped) {
      scoped = at;
      known = null;
    }
    if (!now) return;
    const arrived = arrivedIds(known, now);
    known = now;
    for (const id of arrived) {
      const key = keyOf(id);
      arrive(elementOf(id), key ? takeRect(key) : null);
    }
  }, { flush: "post", immediate: true });
}
