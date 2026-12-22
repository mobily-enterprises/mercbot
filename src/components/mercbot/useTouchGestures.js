import { onBeforeUnmount, ref } from "vue";
import { HOLD_MS, endGesture, holdGesture, moveGesture, startGesture } from "./messageGestures.js";

/**
 * Touch gestures on a list's items (amazing mode, messageGestures.js): a touch held still HOLD_MS calls `hold(item,
 * [x, y])`, and one pulled right far enough calls `swipe(item)` as the finger lifts, each only for an item `takes`
 * (a touch, never a mouse or a pen, which keep their right-click). A touch from the screen's edge is the edge swipes',
 * and one going up or down the page scrolling. `start`, `move` and `end` are the item's pointerdown, pointermove and
 * pointerup (pointercancel: `end(event, true)`); `pullOf(item)` how far the item follows the finger now, in px; and
 * `tapAfterHold()` whether the tap ending a hold is the one now, to be ignored (it is said once).
 * @param {{ takes: (item: any) => boolean, hold: (item: any, at: number[]) => void, swipe: (item: any) => void, key?: (item: any) => any }} actions
 */
export function useTouchGestures({ takes, hold, swipe, key = (item) => item.id }) {
  const touch = ref({ item: null, gesture: null });
  let holdTimer = null;
  let held = false;
  const touching = (item) => touch.value.item !== null && key(touch.value.item) === key(item);

  function start(event, item) {
    clearTimeout(holdTimer);
    held = false;
    touch.value = { item: null, gesture: null };
    if (event.pointerType !== "touch" || !takes(item)) return;
    const gesture = startGesture({ x: event.clientX, y: event.clientY, width: window.innerWidth });
    if (gesture.phase === "edge") return;
    touch.value = { item, gesture };
    const at = [event.clientX, event.clientY];
    holdTimer = setTimeout(() => {
      if (!touching(item)) return;
      touch.value = { item, gesture: holdGesture(touch.value.gesture) };
      if (touch.value.gesture.phase !== "held") return;
      held = true;
      hold(item, at);
    }, HOLD_MS);
  }
  function move(event) {
    if (!touch.value.gesture) return;
    touch.value = { ...touch.value, gesture: moveGesture(touch.value.gesture, { x: event.clientX, y: event.clientY }) };
    if (touch.value.gesture.phase !== "pending") clearTimeout(holdTimer);
  }
  function end(_event, cancelled = false) {
    clearTimeout(holdTimer);
    const { item, gesture } = touch.value;
    touch.value = { item: null, gesture: null };
    if (gesture && endGesture(gesture, cancelled) === "reply") swipe(item);
  }
  const pullOf = (item) => (touching(item) && touch.value.gesture.phase === "swipe" ? touch.value.gesture.pull : 0);
  function tapAfterHold() {
    const was = held;
    held = false;
    return was;
  }
  onBeforeUnmount(() => clearTimeout(holdTimer));
  return { start, move, end, pullOf, tapAfterHold };
}
