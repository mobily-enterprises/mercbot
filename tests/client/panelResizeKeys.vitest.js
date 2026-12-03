import { describe, expect, it } from "vitest";
import { emitResizeKey } from "../../src/components/mercbot/pointerDrag.js";

// A panel's resize edge (the details beside a chat, the app kept beside it) by keyboard: it takes focus, and the left
// and right arrows move its edge 16px as dragging it would, so the panel widens or narrows; other keys pass. The edge's
// handle sits 4px outside the panel (left: -4px), so the edge is 4px right of the handle's left.

/** A key pressed on a handle whose left is at `left`, noting whether the page kept it. */
function pressed(key, left = 996) {
  const event = { key, prevented: false, currentTarget: { getBoundingClientRect: () => ({ left }) }, preventDefault() { this.prevented = true; } };
  const emitted = [];
  emitResizeKey(event, (name, value) => emitted.push([name, value]));
  return { emitted, prevented: event.prevented };
}

describe("a panel's resize edge by keyboard", () => {
  it("moves its edge 16px left with the left arrow, widening the panel", () => {
    expect(pressed("ArrowLeft")).toEqual({ emitted: [["resize", { x: 984 }]], prevented: true });
  });

  it("moves its edge 16px right with the right arrow, narrowing the panel", () => {
    expect(pressed("ArrowRight")).toEqual({ emitted: [["resize", { x: 1016 }]], prevented: true });
  });

  it("leaves every other key alone", () => {
    expect(pressed("Tab")).toEqual({ emitted: [], prevented: false });
  });
});
