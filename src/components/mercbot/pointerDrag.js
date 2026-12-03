// Follows a pointer from pointerdown until release, reporting each clientX.
function trackPointerDrag(event, onMove) {
  const handle = event.currentTarget;
  handle.setPointerCapture(event.pointerId);
  const move = (moveEvent) => onMove(moveEvent.clientX);
  const stop = () => {
    handle.removeEventListener("pointermove", move);
    handle.removeEventListener("pointerup", stop);
    handle.removeEventListener("pointercancel", stop);
  };
  handle.addEventListener("pointermove", move);
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
}

/** Follows a panel's resize handle, emitting `resize` with each clientX as `{ x }`. */
export function emitResizeDrag(event, emit) {
  trackPointerDrag(event, (x) => emit("resize", { x }));
}

// A resize handle sits 4px outside its panel's edge (left: -4px); the arrows move that edge this far.
const HANDLE_OUTSET = 4;
const KEY_STEP = 16;

/**
 * A panel's resize handle by keyboard: the left and right arrows move its edge `KEY_STEP`px, emitting `resize` with the
 * edge's new clientX as `{ x }`, as dragging it would. Other keys pass.
 */
export function emitResizeKey(event, emit) {
  const step = { ArrowLeft: -KEY_STEP, ArrowRight: KEY_STEP }[event.key];
  if (!step) return;
  event.preventDefault();
  emit("resize", { x: event.currentTarget.getBoundingClientRect().left + HANDLE_OUTSET + step });
}
