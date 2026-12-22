import { onBeforeUnmount, ref, watch } from "vue";
import { PAN_SETTLES_MS, WORLD_WIDTH, clampPan } from "./roomScenes.js";
import { LONG_PRESS_MS } from "./tappables.js";

/**
 * A room's picture dragged sideways, and a long press on it (MercbotRoomScene.vue, plan item 10, P4), apart from the
 * scene's drawing. `band()` whether the header shows its band (no dragging there), `width()` how wide it's drawn, `room()`
 * the room drawn (another starts from the middle), `showLabels()` what a long press on none of its things does. Answers
 * the pan (`pan`, `settling`), the scene's pointer handlers, and `reveal` / `concealLater` for a thing's keyboard focus.
 * @param {{ band: () => boolean, width: () => number, room: () => unknown, showLabels: () => void }} scene
 */
export function useScenePan({ band, width, room, showLabels }) {
  // Dragging the world sideways (P4): a pointer moving more than a few px sideways from where it pressed drags it (a
  // shorter move stays a tap on whatever it pressed), and the click that ends a drag is swallowed. Eight seconds after
  // it's let go the world settles back to its middle.
  const DRAGS_AFTER_PX = 8;
  const pan = ref(0);
  const settling = ref(false);
  let pressed = null;
  let dragged = false;
  let settleTimer = null;
  // A press held LONG_PRESS_MS on none of its things, without dragging, shows their labels.
  let pressTimer = null;
  let pressedLong = false;
  function panStart(event) {
    if (band() || event.button) return;
    clearTimeout(settleTimer);
    settling.value = false;
    pressed = { id: event.pointerId, x: event.clientX, from: pan.value };
    dragged = false;
    clearTimeout(pressTimer);
    pressedLong = false;
    const onThing = Boolean(event.target && event.target.closest(".mb-tappable"));
    if (!onThing) {
      pressTimer = setTimeout(() => {
        pressedLong = true;
        showLabels();
      }, LONG_PRESS_MS);
    }
  }
  function panMove(event) {
    if (!pressed || event.pointerId !== pressed.id) return;
    const moved = event.clientX - pressed.x;
    if (!dragged && Math.abs(moved) <= DRAGS_AFTER_PX) return;
    clearTimeout(pressTimer);
    // The drag keeps the pointer, wherever it goes (a page's scene; a test's pointer has no element).
    if (!dragged && event.currentTarget) event.currentTarget.setPointerCapture(event.pointerId);
    dragged = true;
    pan.value = clampPan(pressed.from + moved, width());
  }
  function panEnd(event) {
    if (!pressed || event.pointerId !== pressed.id) return;
    pressed = null;
    clearTimeout(pressTimer);
    if (pan.value) settleTimer = setTimeout(settleBack, PAN_SETTLES_MS);
  }
  function settleBack() {
    settling.value = true;
    pan.value = 0;
  }
  // A thing the keyboard reaches off the visible picture (a phone sees its middle) brings the world round to it, a little
  // clear of the edge, as a drag would; once the focus leaves the things, the world settles back as after a drag. A
  // thing tapped is in view already: only the keyboard's focus (":focus-visible") moves it.
  const REVEAL_CLEAR_PX = 8;
  /** A thing at `x`, `w` wide in the world, took the focus (`event`, its focusin, on the thing's button). */
  function reveal({ x, w }, event) {
    if (band() || !event.target.matches(":focus-visible")) return;
    const half = width() / 2 - REVEAL_CLEAR_PX;
    const left = x - WORLD_WIDTH / 2 + pan.value;
    const right = left + w;
    const to = left < -half ? pan.value - half - left : right > half ? pan.value + half - right : pan.value;
    clearTimeout(settleTimer);
    if (clampPan(to, width()) === pan.value) return;
    settling.value = true;
    pan.value = clampPan(to, width());
  }
  /** The focus left a thing: the world settles back after a while, unless the next thing focused moves it again. */
  function concealLater() {
    clearTimeout(settleTimer);
    if (pan.value) settleTimer = setTimeout(settleBack, PAN_SETTLES_MS);
  }
  // A touch held long asks for the browser's own menu as well: the labels answer it instead.
  function quietLongPress(event) {
    if (pressedLong) event.preventDefault();
    pressedLong = false;
  }
  function swallowDrag(event) {
    if (!dragged) return;
    dragged = false;
    event.stopPropagation();
    event.preventDefault();
  }
  // The band, or another room, starts from the middle.
  watch(() => [band(), room()], () => {
    clearTimeout(settleTimer);
    pressed = null;
    pan.value = 0;
  });
  onBeforeUnmount(() => [settleTimer, pressTimer].forEach(clearTimeout));

  return { pan, settling, panStart, panMove, panEnd, quietLongPress, swallowDrag, reveal, concealLater };
}
