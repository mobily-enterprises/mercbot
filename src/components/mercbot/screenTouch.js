// A computer's screen under a person's fingers (D-201): one finger is the mouse while they have control (a tap clicks,
// a drag drags, a long press right-clicks), two fingers move the view around and pinch it in and out, up to MAX_ZOOM.
// noVNC never sees the touches: its own gestures would scroll and zoom the computer's desktop instead of the view. The
// view zooms by growing the box noVNC fits the desktop into, inside a viewport that scrolls, so a tap at any zoom lands
// where noVNC reckons it does (a CSS transform would move the picture but not its sums).

export const MAX_ZOOM = 4;
const TAP_MOVE = 10;
const LONG_PRESS_MS = 600;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

/**
 * The zoom and scroll a pinch gives: the point under the fingers' middle when it started stays under their middle now.
 * @param {{ zoom: number, left: number, top: number, mid: { x: number, y: number }, distance: number }} start
 * @param {{ mid: { x: number, y: number }, distance: number }} now
 * @param {{ width: number, height: number }} size the viewport's
 */
export function pinched(start, now, size) {
  const zoom = clamp(start.zoom * (now.distance / (start.distance || 1)), 1, MAX_ZOOM);
  const ratio = zoom / start.zoom;
  return {
    zoom,
    left: clamp((start.left + start.mid.x) * ratio - now.mid.x, 0, size.width * (zoom - 1)),
    top: clamp((start.top + start.mid.y) * ratio - now.mid.y, 0, size.height * (zoom - 1))
  };
}

/** Two touches' middle, relative to `box`, and how far apart they are. */
function spread(touches, box) {
  const [a, b] = [touches[0], touches[1]];
  return {
    mid: { x: (a.clientX + b.clientX) / 2 - box.left, y: (a.clientY + b.clientY) / 2 - box.top },
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  };
}

/**
 * Takes the touches on `viewport`: `canvas()` is noVNC's canvas, which gets the mouse; `control()` whether the person
 * has the computer; `view()` the zoom and scroll now; `show(zoom, left, top)` applies a new one. Answers the detach.
 */
export function attachScreenTouch(viewport, { canvas, control, view, show }) {
  let finger = null;
  let pinch = null;
  // After a pinch, the finger left on the glass does nothing until every finger is up.
  let resting = false;
  let pressTimer = null;

  function mouse(type, point, button = 0) {
    const target = canvas();
    if (!target) return;
    const buttons = type === "mouseup" ? 0 : button === 2 ? 2 : 1;
    target.dispatchEvent(new MouseEvent(type, { clientX: point.x, clientY: point.y, button, buttons: type === "mousemove" && !finger?.dragging ? 0 : buttons, bubbles: true, cancelable: true }));
  }
  function click(point, button) {
    mouse("mousemove", point);
    mouse("mousedown", point, button);
    mouse("mouseup", point, button);
  }
  function letGo() {
    clearTimeout(pressTimer);
    if (finger?.dragging) mouse("mouseup", finger.last);
    finger = null;
  }

  function onStart(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.touches.length >= 2) {
      letGo();
      const now = view();
      pinch = { ...now, ...spread(event.touches, viewport.getBoundingClientRect()) };
      return;
    }
    if (resting) return;
    const touch = event.touches[0];
    const at = { x: touch.clientX, y: touch.clientY };
    finger = { start: at, last: at, moved: false, dragging: false, done: false, view: view() };
    clearTimeout(pressTimer);
    pressTimer = setTimeout(() => {
      if (!finger || finger.moved || !control()) return;
      click(finger.start, 2);
      finger.done = true;
    }, LONG_PRESS_MS);
  }

  function onMove(event) {
    event.preventDefault();
    event.stopPropagation();
    if (pinch && event.touches.length >= 2) {
      const box = viewport.getBoundingClientRect();
      const next = pinched(pinch, spread(event.touches, box), { width: box.width, height: box.height });
      show(next.zoom, next.left, next.top);
      return;
    }
    if (!finger || finger.done) return;
    const touch = event.touches[0];
    finger.last = { x: touch.clientX, y: touch.clientY };
    if (!finger.moved && Math.hypot(finger.last.x - finger.start.x, finger.last.y - finger.start.y) < TAP_MOVE) return;
    finger.moved = true;
    clearTimeout(pressTimer);
    if (control()) {
      if (!finger.dragging) {
        mouse("mousemove", finger.start);
        mouse("mousedown", finger.start);
        finger.dragging = true;
      }
      mouse("mousemove", finger.last);
    } else {
      // Watching, one finger moves the view too.
      const { zoom, left, top } = finger.view;
      show(zoom, left - (finger.last.x - finger.start.x), top - (finger.last.y - finger.start.y));
    }
  }

  function onEnd(event) {
    event.preventDefault();
    event.stopPropagation();
    if (pinch) {
      if (event.touches.length < 2) pinch = null;
      resting = event.touches.length > 0;
      return;
    }
    if (event.touches.length) return;
    resting = false;
    if (finger && !finger.done && !finger.moved && control()) {
      clearTimeout(pressTimer);
      click(finger.start, 0);
      finger = null;
      return;
    }
    letGo();
  }

  const options = { capture: true, passive: false };
  viewport.addEventListener("touchstart", onStart, options);
  viewport.addEventListener("touchmove", onMove, options);
  viewport.addEventListener("touchend", onEnd, options);
  viewport.addEventListener("touchcancel", onEnd, options);
  return () => {
    letGo();
    viewport.removeEventListener("touchstart", onStart, options);
    viewport.removeEventListener("touchmove", onMove, options);
    viewport.removeEventListener("touchend", onEnd, options);
    viewport.removeEventListener("touchcancel", onEnd, options);
  };
}
