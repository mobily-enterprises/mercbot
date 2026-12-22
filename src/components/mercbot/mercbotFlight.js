import { morphFrames, morphFrom, rememberRect, takeRect } from "./morph.js";

// Mercbot moves to where it ends up (amazing mode, D-322; the owner, 21 Dec 2026: "I want mercbot to always 'move' to
// where it will end up"): wherever its face is about to leave its place (the first home's big Mercbot as the home opens,
// the cloud above the chat as a room opens, its place in one room as another opens), where it was is noted
// (rememberMercbot), and where it shows up next it flies from there (flyMercbot): a hop along the way, growing or
// shrinking to its new size, one move of the shared transition kit (morph.js). Where nothing was noted a moment before,
// it just appears; with reduced motion it fades in where it is.

const KEY = "mercbot";

/** Notes where Mercbot's face is now, as it's about to leave. @param {Element | null | undefined} element */
export function rememberMercbot(element) {
  rememberRect(KEY, element);
}

/**
 * The flight from the place it left to the place it's in, both as the page lays them out, as `{ frames, duration }`: it
 * starts where it was (moved back there and scaled to its old size), hops along the way, turning a little, and lands.
 * Where it goes much smaller (the big cloud into a room) it first shrinks where it is, then travels; where it goes much
 * bigger (back to the big cloud) it travels at its old size, then grows where it lands (the owner, 21 Dec 2026: "if
 * it's big it needs to become small and then move"). `local` is how much its place's own parents scale it (the band
 * draws the big cloud scaled down), so the move is given in its own units.
 * @param {{ left: number, top: number, width: number, height: number }} from
 * @param {{ left: number, top: number, width: number, height: number }} to
 * @param {number} [local]
 */
export function flightFrames(from, to, local = 1) {
  return morphFrames(from, to, { kind: "place", hop: true, local });
}

/**
 * Flies Mercbot's face into `element` from where it was noted a moment ago, and forgets that place (kept while there's
 * no element yet, as a face still loading). Answers the flight (a Web Animation), or null when it doesn't fly. `kind`
 * is how long it takes: a room entry's short version once the person knows the way (morph.js noteRoomEntry).
 * @param {Element | null | undefined} element
 * @param {{ kind?: "place" | "placeShort" }} [options]
 */
export function flyMercbot(element, { kind = "place" } = {}) {
  if (!element) return null;
  return morphFrom(takeRect(KEY), element, { kind, hop: true });
}
