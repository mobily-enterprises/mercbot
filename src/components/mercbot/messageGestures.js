// Touch gestures in amazing mode (D-322, design P14): on a phone a message swiped right is answered (Reply), and a
// message or a room's tile held is its menu. A touch that starts within EDGE_ZONE of the screen's left or right edge is
// never one of these: it belongs to the edge swipes (the plan's phone rule, "edge swipes start within 16 px of the
// edge, message swipes elsewhere"), so the two never clash. A touch that moves up or down first is the page scrolling:
// it is given up, and nothing follows the finger. Pure, so the thresholds and the edge rule are tested once; the
// component keeps the state, moves the message by `pull` and starts a HOLD_MS timer that calls holdGesture.

/** How far from the screen's left or right edge a touch belongs to the edge swipes. */
export const EDGE_ZONE = 16;
/** How far a finger moves before the touch is a swipe or a scroll: under it, it may still be a hold. */
export const SLOP = 10;
/** How far right a message is pulled to be answered as the finger lifts. */
export const REPLY_PULL = 56;
/** The furthest a message follows the finger. */
export const MAX_PULL = 72;
/** How long a still finger is held for the menu. */
export const HOLD_MS = 500;

/** Whether a touch at `x` starts in an edge swipe's zone of a screen `width` wide. */
export const atEdge = (x, width) => x <= EDGE_ZONE || x >= width - EDGE_ZONE;

/**
 * A touch begun at (x, y) on a screen `width` wide: { from, phase, pull }. Its phase is "edge" (an edge swipe's, left
 * alone), "pending" (not decided yet), "swipe" (a pull to the right, followed), "scroll" (given up), or "held" (its menu
 * opened); `pull` how far the message follows the finger.
 * @param {{ x: number, y: number, width: number }} touch
 */
export function startGesture({ x, y, width }) {
  return { from: { x, y }, phase: atEdge(x, width) ? "edge" : "pending", pull: 0 };
}

/**
 * The touch moved to (x, y). Past SLOP a pending touch is decided: rightwards more than up or down, a swipe; else a
 * scroll (or a pull to the left, which answers nothing), given up for good. A swipe follows the finger to MAX_PULL,
 * never left of where it began.
 * @param {ReturnType<typeof startGesture>} gesture
 * @param {{ x: number, y: number }} point
 */
export function moveGesture(gesture, { x, y }) {
  const dx = x - gesture.from.x;
  const dy = y - gesture.from.y;
  if (gesture.phase === "pending") {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return gesture;
    if (dx <= Math.abs(dy)) return { ...gesture, phase: "scroll", pull: 0 };
    return { ...gesture, phase: "swipe", pull: Math.min(Math.max(dx, 0), MAX_PULL) };
  }
  if (gesture.phase === "swipe") return { ...gesture, pull: Math.min(Math.max(dx, 0), MAX_PULL) };
  return gesture;
}

/** HOLD_MS passed: a touch still pending (the finger kept still) is held, its menu opening; any other stays as it is. */
export const holdGesture = (gesture) => (gesture.phase === "pending" ? { ...gesture, phase: "held" } : gesture);

/**
 * The finger lifted (or the touch was cancelled, `cancelled`): what it asks for, "reply" (a swipe pulled REPLY_PULL or
 * more), or null. A held touch has opened its menu already.
 * @param {ReturnType<typeof startGesture>} gesture
 * @param {boolean} [cancelled]
 */
export const endGesture = (gesture, cancelled = false) =>
  (!cancelled && gesture.phase === "swipe" && gesture.pull >= REPLY_PULL ? "reply" : null);
