import { afterEach, describe, expect, it, vi } from "vitest";
import { interrupt, morphFrames, morphFrom, rectMemory, rememberRect, takeRect } from "../../src/components/mercbot/morph.js";

// Anything that changes place or size in amazing mode travels from where it was (morph.js, P15): where it was is noted
// before the change (rememberRect), and where it is after it, it plays one transform from there (morphFrom), on its own
// layer only while it plays. A new move finishes the one still playing first, so it starts from where things really
// are; under reduced motion it cross-fades in place; in a hidden tab it just appears. The client tests have no DOM, so
// an element here is a stand-in with a box on the page and an animate() that records what it plays.
const EASE = "cubic-bezier(0.4, 0, 0.2, 1)";

afterEach(() => {
  interrupt();
  vi.unstubAllGlobals();
});

/** A stand-in element laid out at `box`, `laidOutWidth` wide before its parents scale it. */
function elementAt(box, laidOutWidth = box.width) {
  const element = {
    box,
    style: {},
    played: [],
    offsetWidth: laidOutWidth,
    getBoundingClientRect: () => element.box,
    animate(frames, timing) {
      const listeners = { finish: [], cancel: [] };
      const animation = {
        frames,
        timing,
        finished: false,
        addEventListener: (type, listener) => listeners[type].push(listener),
        finish() {
          animation.finished = true;
          for (const listener of listeners.finish) listener();
        }
      };
      element.played.push(animation);
      return animation;
    }
  };
  return element;
}

describe("the frames of a move", () => {
  it("start where it was, at its old size, and end in its new place", () => {
    expect(morphFrames({ left: 0, top: 0, width: 40, height: 40 }, { left: 100, top: 50, width: 40, height: 40 })).toEqual({
      duration: 560,
      frames: [{ transform: "translate(-100px, -50px) scale(1)", easing: EASE }, { transform: "translate(0px, 0px) scale(1)" }]
    });
  });

  it("scale width and height each on its own when the shape changes, as the screen slot grows to the full live view", () => {
    const slot = { left: 530, top: 20, width: 140, height: 84 };
    const full = { left: 0, top: 0, width: 1280, height: 720 };
    expect(morphFrames(slot, full, { growLast: false }).frames).toEqual([
      { transform: "translate(-40px, -298px) scale(0.11, 0.12)", easing: EASE },
      { transform: "translate(0px, 0px) scale(1)" }
    ]);
  });

  it("much bigger, travel at the old size first and grow where it lands", () => {
    const { frames } = morphFrames({ left: 530, top: 20, width: 140, height: 84 }, { left: 0, top: 0, width: 1280, height: 720 });
    expect(frames).toEqual([
      { transform: "translate(-40px, -298px) scale(0.11, 0.12)", easing: EASE },
      { transform: "translate(0px, 0px) scale(0.11, 0.12)", offset: 0.62, easing: EASE },
      { transform: "translate(0px, 0px) scale(1)" }
    ]);
  });

  it("shrink where it is first and then travel, when asked to even for a small change of size", () => {
    const { frames } = morphFrames({ left: 0, top: 0, width: 48, height: 48 }, { left: 100, top: 0, width: 40, height: 40 }, { shrinkFirst: true });
    expect(frames).toEqual([
      { transform: "translate(-96px, 4px) scale(1.2)", easing: EASE },
      { transform: "translate(-96px, 4px) scale(1)", offset: 0.35, easing: EASE },
      { transform: "translate(0px, 0px) scale(1)" }
    ]);
  });

  it("fade in along the way when it arrives from nothing", () => {
    const box = { left: 0, top: 0, width: 40, height: 40 };
    expect(morphFrames(box, box, { kind: "small", fade: true })).toEqual({
      duration: 200,
      frames: [{ transform: "translate(0px, 0px) scale(1)", opacity: 0, easing: EASE }, { transform: "translate(0px, 0px) scale(1)", opacity: 1 }]
    });
  });
});

describe("a move on the page", () => {
  it("plays its frames on the element, staged frames easing on their own, on its own layer only while it plays", () => {
    const element = elementAt({ left: 100, top: 50, width: 40, height: 40 });
    const animation = morphFrom({ left: 0, top: 0, width: 40, height: 40 }, element, { kind: "placeShort" });
    const playing = element.style.willChange;
    animation.finish();
    expect([animation.frames[0].transform, animation.timing, playing, element.style.willChange])
      .toEqual(["translate(-100px, -50px) scale(1)", { duration: 360, easing: "linear" }, "transform", ""]);
  });

  it("moves in the element's own units where its parents scale it", () => {
    // Laid out 50px wide, drawn 40px wide: its parents scale it 0.8.
    const element = elementAt({ left: 100, top: 50, width: 40, height: 40 }, 50);
    expect(morphFrom({ left: 0, top: 0, width: 40, height: 40 }, element).frames[0].transform).toBe("translate(-125px, -62px) scale(1)");
  });

  it("doesn't play when where it was isn't known, or when it isn't on the page", () => {
    const shown = elementAt({ left: 0, top: 0, width: 40, height: 40 });
    const hidden = elementAt({ left: 0, top: 0, width: 0, height: 0 });
    expect([morphFrom(null, shown), morphFrom({ left: 0, top: 0, width: 40, height: 40 }, hidden), shown.played.length + hidden.played.length])
      .toEqual([null, null, 0]);
  });

  it("cross-fades in place under reduced motion", () => {
    vi.stubGlobal("window", { matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" }) });
    const element = elementAt({ left: 100, top: 50, width: 40, height: 40 });
    const animation = morphFrom({ left: 0, top: 0, width: 80, height: 80 }, element);
    expect([animation.frames, animation.timing, element.style.willChange])
      .toEqual([[{ opacity: 0, easing: EASE }, { opacity: 1 }], { duration: 120, easing: "linear" }, "opacity"]);
  });

  it("just appears in a hidden tab", () => {
    vi.stubGlobal("document", { hidden: true });
    expect(morphFrom({ left: 0, top: 0, width: 40, height: 40 }, elementAt({ left: 100, top: 50, width: 40, height: 40 }))).toBeNull();
  });
});

describe("a new move while one plays", () => {
  it("finishes every move still playing", () => {
    const from = { left: 0, top: 0, width: 40, height: 40 };
    const first = morphFrom(from, elementAt({ left: 100, top: 0, width: 40, height: 40 }));
    const second = morphFrom(from, elementAt({ left: 0, top: 100, width: 40, height: 40 }));
    interrupt();
    expect([first.finished, second.finished]).toEqual([true, true]);
  });

  it("on the same element finishes the old one before measuring where it lands", () => {
    const element = elementAt({ left: 100, top: 0, width: 40, height: 40 });
    const first = morphFrom({ left: 0, top: 0, width: 40, height: 40 }, element);
    // Mid-flight the element is drawn somewhere along the way; once the old move finishes it is in its place.
    element.box = { left: 60, top: 0, width: 40, height: 40 };
    const finishing = first.finish;
    first.finish = () => {
      element.box = { left: 100, top: 0, width: 40, height: 40 };
      finishing();
    };
    const second = morphFrom({ left: 300, top: 0, width: 40, height: 40 }, element);
    expect([first.finished, second.frames[0].transform]).toEqual([true, "translate(200px, 0px) scale(1)"]);
  });

  it("leaves a move that already finished alone", () => {
    const element = elementAt({ left: 100, top: 0, width: 40, height: 40 });
    const first = morphFrom({ left: 0, top: 0, width: 40, height: 40 }, element);
    first.finish();
    first.finished = "once";
    interrupt();
    expect(first.finished).toBe("once");
  });
});

describe("where something was", () => {
  it("is kept by its name for four seconds, and given once", () => {
    let now = 1000;
    const memory = rectMemory(() => now);
    memory.remember("mercbot", elementAt({ left: 1, top: 2, width: 3, height: 4 }));
    now += 4000;
    expect([memory.take("mercbot"), memory.take("mercbot")]).toEqual([{ left: 1, top: 2, width: 3, height: 4 }, null]);
  });

  it("is forgotten after four seconds", () => {
    let now = 1000;
    const memory = rectMemory(() => now);
    memory.remember("bubble", elementAt({ left: 1, top: 2, width: 3, height: 4 }));
    now += 4001;
    expect(memory.take("bubble")).toBeNull();
  });

  it("is kept for each name on its own, and not at all for what isn't on the page", () => {
    const memory = rectMemory(() => 0);
    memory.remember("door", elementAt({ left: 1, top: 2, width: 3, height: 4 }));
    memory.remember("slot", elementAt({ left: 5, top: 6, width: 0, height: 0 }));
    memory.remember("nothing", null);
    expect([memory.take("slot"), memory.take("nothing"), memory.take("door")]).toEqual([null, null, { left: 1, top: 2, width: 3, height: 4 }]);
  });

  it("is kept for the whole page by rememberRect and takeRect", () => {
    rememberRect("thumbnail", elementAt({ left: 1, top: 2, width: 3, height: 4 }));
    expect([takeRect("thumbnail"), takeRect("thumbnail")]).toEqual([{ left: 1, top: 2, width: 3, height: 4 }, null]);
  });
});

// Mercbot's own chat between its band and its big size (the owner, 21 Dec 2026: "the bot should shrink in size slowly and
// move"): each piece placed by a CSS transform of its own (his cloud, his name, his monitor) plays its move on top of it
// (`onTop`), from its old box to its new one, scaling as it travels, so it neither snaps nor loses its own placing.
describe("a move on top of an element's own transform", () => {
  const placed = (box, laidOut, origin) => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("getComputedStyle", () => ({ transformOrigin: origin }));
    return Object.assign(elementAt(box, laidOut.width), { offsetHeight: laidOut.height });
  };

  it("adds to it, from the old box: the big cloud shrinking into the band, in its own already scaled units", () => {
    // The cloud is 240 px laid out, scaled to 0.367 in the band (88 px on the screen); big, it was 204 px.
    const cloud = placed({ left: 540, top: 66, width: 88, height: 88 }, { width: 240, height: 240 }, "120px 120px");
    morphFrom({ left: 538, top: 80, width: 204, height: 204 }, cloud, { shrinkFirst: false, growLast: false, onTop: true });
    const [move] = cloud.played;
    expect([move.timing.composite, move.frames.map((frame) => frame.transform)]).toEqual(["add", ["translate(153px, 196px) scale(2.32)", "translate(0px, 0px) scale(1)"]]);
  });

  it("allows for an origin off its middle, as the monitor's right edge, which scaling would otherwise drift", () => {
    const monitor = placed({ left: 19, top: 100, width: 80, height: 69 }, { width: 80, height: 69 }, "80px 34.5px");
    morphFrom({ left: 0, top: 80, width: 96, height: 83 }, monitor, { shrinkFirst: false, growLast: false, onTop: true });
    expect(monitor.played[0].frames[0].transform).toBe("translate(-3px, -13px) scale(1.2)");
  });
});
