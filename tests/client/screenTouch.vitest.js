import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ZOOM, attachScreenTouch, pinched } from "../../src/components/mercbot/screenTouch.js";

// A computer's screen under the fingers (D-201): one finger is the mouse while the person has control, two move and
// pinch the view, and noVNC never sees a touch. The viewport, noVNC's canvas and the mouse events are stand-ins: the
// viewport keeps its listeners, the canvas what it was sent.
class FakeMouseEvent {
  constructor(type, init) {
    Object.assign(this, { type }, init);
  }
}

function setup({ control = true, zoom = 1 } = {}) {
  const listeners = {};
  const sent = [];
  const shown = [];
  const viewport = {
    addEventListener: (type, listener) => { listeners[type] = listener; },
    removeEventListener: (type) => { delete listeners[type]; },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 400 })
  };
  const canvas = { dispatchEvent: (event) => sent.push([event.type, event.clientX, event.clientY, event.button]) };
  let view = { zoom, left: 0, top: 0 };
  const detach = attachScreenTouch(viewport, {
    canvas: () => canvas,
    control: () => control,
    view: () => view,
    show: (next, left, top) => {
      view = { zoom: next, left, top };
      shown.push(view);
    }
  });
  const touch = (type, points) => {
    const event = {
      touches: points.map(([clientX, clientY]) => ({ clientX, clientY })),
      preventDefault: vi.fn(),
      stopPropagation: vi.fn()
    };
    listeners[type](event);
    return event;
  };
  return { touch, sent, shown, detach, listeners };
}

beforeEach(() => vi.stubGlobal("MouseEvent", FakeMouseEvent));
afterEach(() => {
  vi.useRealTimers();
});

describe("a pinch", () => {
  it("keeps the point under the fingers where it is, between whole and the most zoom", () => {
    // Fingers 100px apart around (200, 100), then 200px apart there: twice the zoom, the point stays put.
    expect(pinched({ zoom: 1, left: 0, top: 0, mid: { x: 200, y: 100 }, distance: 100 }, { mid: { x: 200, y: 100 }, distance: 200 }, { width: 800, height: 400 }))
      .toEqual({ zoom: 2, left: 200, top: 100 });
    expect(pinched({ zoom: 2, left: 200, top: 100, mid: { x: 200, y: 100 }, distance: 200 }, { mid: { x: 200, y: 100 }, distance: 10 }, { width: 800, height: 400 }))
      .toEqual({ zoom: 1, left: 0, top: 0 });
    expect(pinched({ zoom: 1, left: 0, top: 0, mid: { x: 0, y: 0 }, distance: 10 }, { mid: { x: 0, y: 0 }, distance: 1000 }, { width: 800, height: 400 }).zoom).toBe(MAX_ZOOM);
  });
});

describe("one finger", () => {
  it("clicks where it taps while the person has control, and noVNC never sees the touch", () => {
    const { touch, sent } = setup();
    const start = touch("touchstart", [[120, 80]]);
    touch("touchend", []);
    expect(sent).toEqual([["mousemove", 120, 80, 0], ["mousedown", 120, 80, 0], ["mouseup", 120, 80, 0]]);
    expect([start.preventDefault, start.stopPropagation].map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
  });

  it("drags where it moves while the person has control", () => {
    const { touch, sent } = setup();
    touch("touchstart", [[100, 100]]);
    touch("touchmove", [[160, 100]]);
    touch("touchend", []);
    expect(sent).toEqual([["mousemove", 100, 100, 0], ["mousedown", 100, 100, 0], ["mousemove", 160, 100, 0], ["mouseup", 160, 100, 0]]);
  });

  it("right-clicks on a long press", () => {
    vi.useFakeTimers();
    const { touch, sent } = setup();
    touch("touchstart", [[50, 50]]);
    vi.advanceTimersByTime(600);
    touch("touchend", []);
    expect(sent).toEqual([["mousemove", 50, 50, 0], ["mousedown", 50, 50, 2], ["mouseup", 50, 50, 2]]);
  });

  it("clicks, not right-clicks, when let go a moment before a long press", () => {
    vi.useFakeTimers();
    const { touch, sent } = setup();
    touch("touchstart", [[50, 50]]);
    vi.advanceTimersByTime(599);
    touch("touchend", []);
    expect(sent).toEqual([["mousemove", 50, 50, 0], ["mousedown", 50, 50, 0], ["mouseup", 50, 50, 0]]);
  });

  it("while only watching, sends nothing and moves the zoomed view instead", () => {
    const { touch, sent, shown } = setup({ control: false, zoom: 2 });
    touch("touchstart", [[300, 200]]);
    touch("touchend", []);
    touch("touchstart", [[300, 200]]);
    touch("touchmove", [[250, 180]]);
    expect(sent).toEqual([]);
    expect(shown.at(-1)).toEqual({ zoom: 2, left: 50, top: 20 });
  });
});

describe("two fingers", () => {
  it("pinch the view in and out and move it, never the computer's mouse", () => {
    const { touch, sent, shown } = setup();
    touch("touchstart", [[150, 100]]);
    touch("touchstart", [[150, 100], [250, 100]]);
    touch("touchmove", [[100, 100], [300, 100]]);
    expect(shown.at(-1)).toEqual({ zoom: 2, left: 200, top: 100 });
    // The finger left after the pinch clicks nothing.
    touch("touchend", [[100, 100]]);
    touch("touchend", []);
    expect(sent).toEqual([]);
  });
});

describe("the screen once let go of", () => {
  it("stops hearing touches once detached", () => {
    const { detach, listeners } = setup();
    detach();
    expect(listeners).toEqual({});
  });
});
