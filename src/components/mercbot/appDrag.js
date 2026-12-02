// Dragging an open app on a computer (D-202): an icon in the bar to beside the chats, and the panel's header back down.
// A press becomes a drag only once the pointer has moved this far, so a click stays a click.
export const DRAG_START = 8;

/** Whether the pointer has moved far enough from where it was pressed to be a drag. */
export const movedEnough = (from, to) => Math.hypot(to.clientX - from.x, to.clientY - from.y) >= DRAG_START;

/**
 * What a press on an app's icon in the bar does as the pointer moves: on a computer a mouse or pen drags it once it has
 * moved far enough ("drag", and goes on dragging); a finger's press and hold survives a tremble and ends only on a
 * real move, such as a swipe along the bar ("cancel-hold"); else nothing yet ("wait").
 * @param {{ computer: boolean, pointerType: string, dragging: boolean, from: { x: number, y: number }, to: { clientX: number, clientY: number } }} press
 */
export function pressMoved({ computer, pointerType, dragging, from, to }) {
  if (computer && pointerType !== "touch") return dragging || movedEnough(from, to) ? "drag" : "wait";
  return movedEnough(from, to) ? "cancel-hold" : "wait";
}
