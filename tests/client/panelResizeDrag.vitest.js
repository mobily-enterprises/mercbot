import { describe, expect, it } from "vitest";
import { emitResizeDrag } from "../../src/components/mercbot/pointerDrag.js";

// A panel's resize edge dragged (the details beside a chat, the app kept beside it): from the press, each move of the
// pointer moves the edge to it, emitting `resize` with the pointer's x, until the pointer is let go or the browser
// cancels the drag; moves after that are the page's, not the panel's. The handle is an EventTarget standing in for the
// element, with the browser's pointer capture.

/** A pointer pressed on a handle, and what the panel was told from then on. */
function pressed() {
  const handle = new EventTarget();
  const captured = [];
  handle.setPointerCapture = (pointerId) => captured.push(pointerId);
  const emitted = [];
  emitResizeDrag({ currentTarget: handle, pointerId: 3 }, (name, value) => emitted.push([name, value]));
  const pointer = (type, clientX) => handle.dispatchEvent(Object.assign(new Event(type), { clientX, pointerId: 3 }));
  return { pointer, emitted, captured };
}

describe("a panel's resize edge dragged", () => {
  it("takes the pointer as it's pressed, so the drag follows it off the handle", () => {
    expect(pressed().captured).toEqual([3]);
  });

  it("moves its edge to the pointer with each move", () => {
    const { pointer, emitted } = pressed();
    pointer("pointermove", 300);
    pointer("pointermove", 320);
    expect(emitted).toEqual([["resize", { x: 300 }], ["resize", { x: 320 }]]);
  });

  it("stops once the pointer is let go", () => {
    const { pointer, emitted } = pressed();
    pointer("pointermove", 300);
    pointer("pointerup", 300);
    pointer("pointermove", 400);
    expect(emitted).toEqual([["resize", { x: 300 }]]);
  });

  it("stops once the browser cancels the drag", () => {
    const { pointer, emitted } = pressed();
    pointer("pointermove", 300);
    pointer("pointercancel", 300);
    pointer("pointermove", 400);
    expect(emitted).toEqual([["resize", { x: 300 }]]);
  });
});
