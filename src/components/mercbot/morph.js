import { nextTick } from "vue";
import { pageMatchesMedia } from "@/browser.js";
import { shellPreferences } from "./shellPreferences.js";

// Anything that changes place or size travels from where it was (amazing mode, P15): Mercbot between his places, a
// bubble, a room's door, the screen slot growing into the live view. Where it was is noted before the change
// (rememberRect, by name), and where it is after it, it plays one Web Animation of a transform from there (morphFrom):
// the browser's compositor plays it, on the element's own layer only while it plays. Every move shares one set of
// timings and one easing; a new move finishes the one still playing first, so it starts from where things really are.
// Under reduced motion it cross-fades in place; in a hidden tab it just appears.

/** How long each kind of move takes, in ms: a small move, a change of place, its short version, the cross-fade. */
export const MOTION = Object.freeze({ small: 200, place: 560, placeShort: 360, fade: 120 });
/** The one easing every move uses. */
export const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

/** How much bigger or smaller it must be for its size to change on its own, before or after it travels. */
const RESIZES = 1.4;
/** How long a noted place waits for its element to show up elsewhere: a new screen takes a moment to open. */
const WAITS_MS = 4000;
/** From which room entry on this device entering a room takes the short version. */
const SHORT_FROM_ENTRY = 4;

const hundredths = (value) => Math.round(value * 100) / 100;

/**
 * The move from the place it left to the place it's in, both as the page lays them out, as `{ frames, duration }`: it
 * starts where it was (moved back there and scaled to its old size) and lands. Where it goes much smaller it first
 * shrinks where it is, then travels (`shrinkFirst`); where it goes much bigger it travels at its old size, then grows
 * where it lands (`growLast`); either can be asked for or refused. `hop` makes it hop along the way, turning a little,
 * as Mercbot does; `fade` fades it in as it comes. `local` is how much its place's own parents scale it, so the move is
 * given in its own units. Each stage eases on its own (the whole move runs linearly), so shrinking, travelling and
 * growing each take their own part of it.
 * @param {{ left: number, top: number, width: number, height: number }} from
 * @param {{ left: number, top: number, width: number, height: number }} to
 * @param {{ kind?: "small" | "place" | "placeShort", shrinkFirst?: boolean, growLast?: boolean, fade?: boolean, hop?: boolean, local?: number }} [options]
 */
export function morphFrames(from, to, { kind = "place", shrinkFirst, growLast, fade = false, hop = false, local = 1 } = {}) {
  const dx = Math.round((from.left + from.width / 2 - (to.left + to.width / 2)) / local);
  const dy = Math.round((from.top + from.height / 2 - (to.top + to.height / 2)) / local);
  const sx = hundredths(from.width / to.width);
  const sy = to.height ? hundredths(from.height / to.height) : sx;
  const resizes = sx >= RESIZES || sx <= 1 / RESIZES;
  const shrinks = sx > 1 && (shrinkFirst ?? sx >= RESIZES);
  const grows = sx < 1 && (growLast ?? sx <= 1 / RESIZES);
  const at = (x, y, w, h, extra = "") => `translate(${x}px, ${y}px) scale(${w === h ? w : `${w}, ${h}`})${extra ? ` ${extra}` : ""}`;
  // A move that changes size hops high, so its journey shows even between nearby places.
  const height = resizes ? 72 : Math.min(60, 24 + Math.round(Math.hypot(dx, dy) / 10));
  const halfway = (w, h) => at(Math.round(dx / 2), Math.round(dy / 2) - height, w, h, `rotate(${dx > 0 ? -8 : 8}deg)`);
  const stage = (transform, offset) => ({ transform, offset, easing: EASE });
  let middle = [];
  if (shrinks) middle = [stage(at(dx, dy, 1, 1), 0.35), ...(hop ? [stage(halfway(1, 1), 0.68)] : [])];
  else if (grows) middle = [...(hop ? [stage(halfway(sx, sy), 0.32)] : []), stage(at(0, 0, sx, sy), 0.62)];
  else if (hop) middle = [stage(halfway(hundredths((sx + 1) / 2), hundredths((sy + 1) / 2)), 0.45)];
  const first = { transform: at(dx, dy, sx, sy), ...(fade ? { opacity: 0 } : {}), easing: EASE };
  const last = { transform: at(0, 0, 1, 1), ...(fade ? { opacity: 1 } : {}) };
  return { duration: MOTION[kind] || MOTION.place, frames: [first, ...middle, last] };
}

/** The cross-fade that replaces travel under reduced motion. */
export function fadeFrames() {
  return { duration: MOTION.fade, frames: [{ opacity: 0, easing: EASE }, { opacity: 1 }] };
}

// readable-check: allow module-state - shared resource: the moves playing on the page, so a new one finishes them first
const playing = new Map();

/**
 * Runs `run` in the `count`th frame from now (1: the next frame's callbacks), answering what cancels it. Asked for as a
 * move ends (its frame's animation step), the first is still the landing frame's.
 * @param {number} count
 * @param {() => void} run
 * @returns {() => void}
 */
export function inFrames(count, run) {
  let left = count;
  let id = 0;
  const step = () => {
    left -= 1;
    if (left > 0) id = requestAnimationFrame(step);
    else run();
  };
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}

/**
 * Finishes the move playing on `element`, or every move playing, so what comes next starts from where things really
 * are.
 * @param {Element} [element]
 */
export function interrupt(element) {
  const moves = element ? [playing.get(element)].filter(Boolean) : [...playing.values()];
  for (const animation of moves) animation.finish();
}

/**
 * Settles once the moves playing now have ended, finished or cancelled; at once when none plays. Work that would take
 * the page's time (a computer's stream opened, say) waits for it, so the move plays smoothly on a slow phone. It settles
 * in the landing frame's animation step: a frame callback asked for then still runs in the landing frame.
 * @returns {Promise<void>}
 */
export function movesPlayed() {
  return Promise.all([...playing.values()].map((animation) => animation.finished.catch(() => null))).then(() => {});
}

/** Whether a move plays now. */
const movesPlaying = () => playing.size > 0;

/**
 * Whether a move plays now, or a place noted a moment ago still waits for the move that starts from it (Mercbot noted as
 * a room opens, his flight starting once it's drawn): what changeLanded waits for.
 */
export const movesComing = () => movesPlaying() || page.waiting();

/** Whether the page draws frames: a browser's, in a tab that shows. */
// readable-check: allow method-probe - platform object: there are no frames outside a browser
const framesDrawn = () => typeof requestAnimationFrame === "function" && !document.hidden;

/**
 * Settles once the moves playing now have landed and their landing frame is drawn: in the next frame's callbacks, as
 * movesPlayed settles in the landing frame itself, and work put on the page there (a read that answered mid-flight)
 * held that last frame of the move on a slow phone (plan item 14). With none playing, as movesPlayed does; in a hidden
 * tab, which draws no frames, as they end.
 * @returns {Promise<void>}
 */
export function movesLanded() {
  if (!movesPlaying()) return movesPlayed();
  return movesPlayed().then(() => new Promise((done) => {
    if (framesDrawn()) inFrames(2, done);
    else done();
  }));
}

/**
 * Settles once the moves a change starts have landed: after the change has been drawn (Vue's next tick), while a place
 * noted as something left it still waits to be moved from (rememberRect: Mercbot's flight into a room starts once the
 * room is drawn, some frames later), frame by frame, then as movesLanded. With no place waiting and no move, within the
 * same task.
 * @returns {Promise<void>}
 */
export async function changeLanded() {
  await nextTick();
  while (framesDrawn() && page.waiting()) await new Promise((next) => inFrames(1, next));
  await movesLanded();
}

/**
 * Where a move played on top of an element's own transform starts from (morphFrom's `onTop`): it scales about the
 * element's transform origin, so where that isn't its middle, its middle drifts as it scales, which the start allows for.
 * @param {{ left: number, top: number, width: number, height: number }} from
 * @param {{ width: number, height: number }} to
 * @param {Element} element
 * @param {number} local
 */
function aboutOrigin(from, to, element, local) {
  const [x, y] = getComputedStyle(element).transformOrigin.split(" ").map((part) => Number.parseFloat(part) || 0);
  const box = /** @type {HTMLElement} */ (element);
  const drift = (scale, size, origin) => local * (scale - 1) * (size / 2 - origin);
  return {
    width: from.width,
    height: from.height,
    left: from.left - drift(from.width / to.width, box.offsetWidth, x),
    top: from.top - drift(to.height ? from.height / to.height : 1, box.offsetHeight, y)
  };
}

/**
 * Moves `element` into its place from `fromRect`, where it was a moment ago (see morphFrames for the options). Answers
 * the move (a Web Animation), or null when it doesn't play: where it was isn't known, it isn't on the page, or the tab
 * is hidden. `onTop` plays it on top of a transform the element has of its own (a CSS one placing it, kept), instead of
 * in its place: the move is then measured in its own, already scaled units, which `local` accounts for.
 * @param {{ left: number, top: number, width: number, height: number } | null | undefined} fromRect
 * @param {Element | null | undefined} element
 * @param {Parameters<typeof morphFrames>[2] & { onTop?: boolean }} [options]
 */
export function morphFrom(fromRect, element, options = {}) {
  if (!fromRect || !element) return null;
  // readable-check: allow method-probe - platform object: there is no document outside a browser
  if (typeof document !== "undefined" && document.hidden) return null;
  // Where it lands is measured in its place, not along the way of a move still playing.
  interrupt(element);
  const to = element.getBoundingClientRect();
  if (!to.width) return null;
  const quiet = pageMatchesMedia("(prefers-reduced-motion: reduce)");
  // How much its parents scale it: its laid-out width against its width on the screen.
  const local = element.offsetWidth ? to.width / element.offsetWidth : 1;
  const { frames, duration } = quiet ? fadeFrames() : morphFrames(options.onTop ? aboutOrigin(fromRect, to, element, local) : fromRect, to, { ...options, local });
  const animation = element.animate(frames, { duration, easing: "linear", ...(options.onTop && !quiet ? { composite: "add" } : {}) });
  element.style.willChange = quiet ? "opacity" : options.fade ? "transform, opacity" : "transform";
  playing.set(element, animation);
  // Its layer is let go two frames after it lands, not in the landing frame, which has enough to draw on a slow phone
  // (plan item 14); unless another move has started on it meanwhile, which keeps it: the third frame callback
  // (inFrames).
  const letGo = () => {
    if (!playing.has(element)) element.style.willChange = "";
  };
  const done = () => {
    if (playing.get(element) !== animation) return;
    playing.delete(element);
    // readable-check: allow method-probe - platform object: with no frames it's let go at once
    if (typeof requestAnimationFrame !== "function") letGo();
    else inFrames(3, letGo);
  };
  animation.addEventListener("finish", done, { once: true });
  animation.addEventListener("cancel", done, { once: true });
  return animation;
}

/**
 * Where things were, by name, each kept for a few seconds and given once; `clock` tells the time in ms.
 * @param {() => number} [clock]
 */
export function rectMemory(clock = Date.now) {
  const places = new Map();
  return {
    /** Notes where `element` is now, as it's about to leave. @param {string} key @param {Element | null | undefined} element */
    remember(key, element) {
      if (!element) return;
      const box = element.getBoundingClientRect();
      if (!box.width) return;
      places.set(key, { rect: { left: box.left, top: box.top, width: box.width, height: box.height }, at: clock() });
    },
    /** Whether a place noted a moment ago still waits to be given. */
    waiting() {
      return [...places.values()].some((place) => clock() - place.at <= WAITS_MS);
    },
    /** Where it was noted a moment ago, forgotten as it's given; null when nothing was, or too long ago. @param {string} key */
    take(key) {
      const place = places.get(key);
      places.delete(key);
      return place && clock() - place.at <= WAITS_MS ? place.rect : null;
    }
  };
}

// readable-check: allow module-state - shared resource: the places things left, between the screen they left and the one they show up in
const page = rectMemory();
/** Notes where `element` is now under `key`, as it's about to leave. */
export const rememberRect = (key, element) => page.remember(key, element);
/** Where `key` was noted a moment ago (null when not, or too long ago), forgotten as it's given. */
export const takeRect = (key) => page.take(key);

/**
 * How the `entries`th room entry on this device moves: the whole change of place, the cast stepping in one by one, for
 * the first few; then the short version, the cast appearing together (the person knows the way by then).
 * @param {number} entries
 */
export function roomEntryMotion(entries) {
  const short = entries >= SHORT_FROM_ENTRY;
  const kind = short ? "placeShort" : "place";
  return { kind, duration: MOTION[kind], together: short };
}

/** Counts a room entry on this device (no further once entries are short), answering how this one moves. */
export function noteRoomEntry() {
  if (shellPreferences.roomEntries < SHORT_FROM_ENTRY) shellPreferences.roomEntries += 1;
  return roomEntryMotion(shellPreferences.roomEntries);
}

/** Whether room entry on this device takes the short version. */
export function roomEntryShort() {
  return shellPreferences.roomEntries >= SHORT_FROM_ENTRY;
}
