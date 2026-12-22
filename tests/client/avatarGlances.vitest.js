import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// An idle face's glances (D-44, amended 2026-12-06 and 2026-12-07): the gaze holds still between glances with nothing
// running, and each glance is one animation the face starts on its irises' layer (Web Animations, transform only), from
// where the irises are, held where it ends, timed as the glances always were: a glance left, back,
// right, up to one side, back, down and back, each taking 4% of the bot's own rhythm; the Builder ponders every 8
// seconds, turning its gaze slowly (12% of the rhythm) from one side to the other. None with reduced motion, none on a
// still face, none while the tab is hidden. After a minute with no input in the tab (pointer, key, touch, scroll, focus)
// an idle face rests, its eyes centred (the Builder's up to one side, as its still face), with no motion at all, and
// glances again on the next input; a bot doing something (thinking, working, attention) keeps its motion, and a face that
// stops glancing hands its irises back to its state's gaze. The page's clock is the test's (fake timers), and its
// elements can animate: each animation the face starts is noted with when it started.
vi.mock("vuetify", () => ({ useTheme: () => ({ current: { value: { dark: false, colors: {} } } }) }));

const { default: MercbotAvatar } = await import("../../src/components/mercbot/MercbotAvatar.vue");
const { builderBotId } = await import("../../src/components/mercbot/builderBot.js");

// Chef's rhythm, from its id: 17 seconds, its glances 12 seconds in when the face shows.
const CHEF = { id: "7", name: "Chef", color: "#E65100", shape: "storm" };
let reduced = false;
let page = null;
beforeEach(() => {
  reduced = false;
  vi.useFakeTimers({ now: 0 });
  page = { visibilityState: "visible", listeners: [], input: {} };
  vi.stubGlobal("window", {
    matchMedia: (query) => ({ matches: query === "(prefers-reduced-motion: reduce)" && reduced }),
    addEventListener: (type, listener) => { page.input[type] = [...(page.input[type] || []), listener]; },
    removeEventListener: (type, listener) => { page.input[type] = (page.input[type] || []).filter((entry) => entry !== listener); }
  });
  vi.stubGlobal("document", {
    get visibilityState() { return page.visibilityState; },
    documentElement: { classList: { toggle() {} } },
    addEventListener: (type, listener) => page.listeners.push(listener),
    removeEventListener: (type, listener) => { page.listeners = page.listeners.filter((entry) => entry !== listener); }
  });
});
afterEach(() => {
  builderBotId.value = null;
  vi.useRealTimers();
});

/** The person does something in the tab: an event of `type` reaches the page. */
const input = (type) => { for (const listener of page.input[type] || []) listener({ type }); };

/**
 * The face mounted with `props()`, its irises' layer an element that can animate, handed to the face as the page's
 * render hands it (the client tests render no template). Each animation started is noted: on which element, when, its
 * keyframes and timing; it runs on the page's clock (linear, as the test reads it).
 */
function mountFace(props) {
  const started = [];
  const irises = {
    animate(keyframes, timing) {
      const at = Date.now();
      const animation = {
        element: this, at, keyframes, timing, cancelled: false, replaceState: "active",
        get playState() { return Date.now() < at + timing.duration ? "running" : "finished"; },
        effect: { getComputedTiming: () => ({ progress: Math.min(1, (Date.now() - at) / timing.duration) }) },
        cancel() { animation.cancelled = true; },
        finish() {}
      };
      started.push(animation);
      return animation;
    }
  };
  const face = bareMountChild(MercbotAvatar, props);
  if (!props().still) face.state().adoptPupil(irises);
  return { ...face, started };
}

/** An animation the face started, in words: where the irises go, from where, how. */
function said({ keyframes, timing }) {
  const [from, to] = keyframes.map((frame) => frame.transform);
  if (!to) return `${from} back to its state in ${timing.duration}ms ${timing.easing}`;
  return timing.duration ? `${from} to ${to} in ${timing.duration}ms ${timing.easing}, held` : `${to} at once, held`;
}

/** The animations the face starts on its irises over the next `ms` of the page's clock, those this moment too, each as `ms-in description`. */
function watchGaze(face, ms) {
  const start = Date.now();
  vi.advanceTimersByTime(ms);
  const moves = face.started.filter((animation) => animation.at >= start);
  expect(new Set(moves.map((animation) => animation.element)).size, "elements the face animates: its irises' one layer").toBeLessThanOrEqual(1);
  return moves.map((animation) => `${animation.at - start} ${said(animation)}`);
}

describe("an idle face's glances (D-44)", () => {
  it("holds where its rhythm is, then glances down, back, left, back, right, up to one side and back, each in 4% of 17 seconds", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 17000)).toEqual([
      "0 translate(0%, 0%) at once, held",
      "1940 translate(0%, 0%) to translate(0%, 2.5%) in 680ms ease-in-out, held",
      "3810 translate(0%, 2.5%) to translate(0%, 0%) in 680ms ease-in-out, held",
      "7380 translate(0%, 0%) to translate(-3%, 0%) in 680ms ease-in-out, held",
      "10100 translate(-3%, 0%) to translate(0%, 0%) in 680ms ease-in-out, held",
      "12480 translate(0%, 0%) to translate(3%, 0%) in 680ms ease-in-out, held",
      "14860 translate(3%, 0%) to translate(1%, -3%) in 680ms ease-in-out, held",
      "16900 translate(1%, -3%) to translate(0%, 0%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("ponders as the Builder: up to one side, turning in 0.96 seconds to the other at 38% of 8 seconds and back at 88%", () => {
    builderBotId.value = "7";
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 8000)).toEqual([
      "0 translate(-3%, -3%) at once, held",
      "3040 translate(-3%, -3%) to translate(3%, -3.5%) in 960ms ease-in-out, held",
      "7040 translate(3%, -3.5%) to translate(-3%, -3%) in 960ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("makes no glance for someone who asks for less motion", () => {
    reduced = true;
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 17000)).toEqual(["0 translate(0%, 0%) at once, held"]);
    face.unmount();
  });

  it("makes no glance on a still face, nor while the face looks at you", async () => {
    const still = mountFace(() => ({ bot: CHEF, state: "idle", still: true }));
    expect(watchGaze(still, 17000)).toEqual([]);
    still.unmount();
    const props = reactive({ bot: CHEF, state: "hover" });
    const hover = mountFace(() => props);
    expect(watchGaze(hover, 17000)).toEqual([]);
    hover.unmount();
  });

  it("stops glancing while the tab is hidden and picks its rhythm up where it is when the tab shows again", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    page.visibilityState = "hidden";
    for (const listener of page.listeners) listener();
    expect(watchGaze(face, 17000)).toEqual(["0 translate(0%, 0%) at once, held", "0 translate(0%, 0%) at once, held"]);
    page.visibilityState = "visible";
    for (const listener of page.listeners) listener();
    expect(watchGaze(face, 2000)).toEqual([
      "0 translate(0%, 0%) at once, held",
      "1940 translate(0%, 0%) to translate(0%, 2.5%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("stops a glance under way at once when the tab hides, nothing else left holding its irises", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(2280);
    page.visibilityState = "hidden";
    for (const listener of page.listeners) listener();
    expect(watchGaze(face, 0)).toEqual(["0 translate(0%, 2.5%) at once, held"]);
    expect(face.started.filter((animation) => !animation.cancelled).map(said), "animations not cancelled").toEqual(["translate(0%, 2.5%) at once, held"]);
    face.unmount();
  });

  it("starts its rhythm again once it no longer looks at you, as its glances always did", async () => {
    const props = reactive({ bot: CHEF, state: "hover" });
    const face = mountFace(() => props);
    vi.advanceTimersByTime(2000);
    props.state = "idle";
    await nextTick();
    expect(watchGaze(face, 2000)).toEqual([
      "0 translate(0%, 0%) at once, held",
      "1940 translate(0%, 0%) to translate(0%, 2.5%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("hands its irises from where they are to its state's own gaze when it stops glancing, holding them no longer", async () => {
    const props = reactive({ bot: CHEF, state: "idle" });
    const face = mountFace(() => props);
    vi.advanceTimersByTime(2280);
    props.state = "hover";
    await nextTick();
    expect(watchGaze(face, 17000)).toEqual(["0 translate(0%, 1.25%) back to its state in 350ms ease"]);
    expect(face.started.filter((animation) => animation.timing.fill === "forwards" && !animation.cancelled), "animations still holding the irises").toEqual([]);
    face.unmount();
  });
});

describe("an idle face rests when nobody is there (D-44)", () => {
  it("rests a minute after the last input, its eyes gliding to the centre, and makes no glance after", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(59000);
    expect(watchGaze(face, 3000)).toEqual(["1000 translate(-3%, 0%) to translate(0%, 0%) in 680ms ease-in-out, held"]);
    expect(face.state().classes).toContain("mb-face--resting");
    expect(watchGaze(face, 60000)).toEqual([]);
    face.unmount();
  });

  it("glances again on the next input, from where its rhythm is", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(122000);
    expect(face.state().classes, "rested before the input").toContain("mb-face--resting");
    input("pointermove");
    expect(face.state().classes).not.toContain("mb-face--resting");
    expect(watchGaze(face, 1000)).toEqual([
      "0 translate(0%, 0%) to translate(0%, 2.5%) in 680ms ease-in-out, held",
      "810 translate(0%, 2.5%) to translate(0%, 0%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("glides on from where its eyes are when an input wakes it as they glide to the centre", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(60340);
    input("keydown");
    expect(watchGaze(face, 1000)).toEqual([
      "0 translate(-1.5%, 0%) to translate(-3%, 0%) in 680ms ease-in-out, held",
      "760 translate(-3%, 0%) to translate(0%, 0%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("glances on its moment even while its eyes still glide awake, from where they are", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(71500);
    input("pointerdown");
    expect(watchGaze(face, 1000)).toEqual([
      "0 translate(0%, 0%) to translate(0%, 2.5%) in 680ms ease-in-out, held",
      "310 translate(0%, 1.14%) to translate(0%, 0%) in 680ms ease-in-out, held"
    ]);
    face.unmount();
  });

  it("puts its rest off for a minute from each input: a key, a touch, a scroll, a focus, a click", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    for (const type of ["keydown", "touchstart", "scroll", "focusin", "pointerdown", "wheel"]) {
      vi.advanceTimersByTime(30000);
      input(type);
      expect(face.state().classes, `${type} at ${Date.now()} ms`).not.toContain("mb-face--resting");
    }
    vi.advanceTimersByTime(59990);
    expect(face.state().classes).not.toContain("mb-face--resting");
    vi.advanceTimersByTime(10);
    expect(face.state().classes).toContain("mb-face--resting");
    face.unmount();
  });

  it("rests the Builder's gaze up to one side, as its still face holds it", () => {
    builderBotId.value = "7";
    const face = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(59000);
    expect(watchGaze(face, 3000)).toEqual([
      "40 translate(-3%, -3%) to translate(3%, -3.5%) in 960ms ease-in-out, held",
      "1000 translate(3%, -3.5%) to translate(-3%, -3%) in 960ms ease-in-out, held"
    ]);
    face.unmount();
  });

  // A sleeping Mercbot's room holds still (plan item 2, P17): the faces there are given a gaze, the middle, and keep it.
  it("keeps a gaze it is given through its rest and the input after it, its irises gliding nowhere", () => {
    const face = mountFace(() => ({ bot: CHEF, state: "idle", gaze: { x: 0, y: 3 } }));
    expect(watchGaze(face, 120000), "as it shows, and resting a minute on").toEqual(["0 translate(0%, 3%) at once, held"]);
    expect(face.state().classes).toContain("mb-face--resting");
    input("pointermove");
    expect(watchGaze(face, 20000), "woken by an input").toEqual([]);
    face.unmount();
  });

  it("rests an asleep face's \"z\" too, and never a bot that is thinking, working or asking for attention", () => {
    for (const state of ["asleep", "thinking", "working", "attention"]) {
      const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state }));
      vi.advanceTimersByTime(120000);
      expect(face.state().classes.includes("mb-face--resting"), state).toBe(state === "asleep");
      face.unmount();
    }
  });
});

// A page shows dozens of faces (the sidebar's, a chat's, its details'): the tab's input and visibility are watched once
// for all of them, not by each face, and a still face, which never glances or rests, watches no input at all (Review
// pass, 2026-12-11: each face added seven input listeners and one for visibility).
describe("the tab watched once for every face", () => {
  const INPUTS = ["pointerdown", "pointermove", "keydown", "touchstart", "wheel", "scroll", "focusin"];
  /** How many listeners the page holds: per input, and for visibility. */
  const held = () => ({ input: INPUTS.map((type) => (page.input[type] || []).length), visibility: page.listeners.length });

  it("holds one listener per input and one for visibility however many faces move, and none once they're gone", () => {
    const moving = ["7", "8", "9"].map((id) => mountFace(() => ({ bot: { ...CHEF, id }, state: "idle" })));
    const still = ["10", "11"].map((id) => mountFace(() => ({ bot: { ...CHEF, id }, state: "idle", still: true })));
    expect(held()).toEqual({ input: [1, 1, 1, 1, 1, 1, 1], visibility: 1 });
    for (const face of moving) face.unmount();
    expect(held(), "still faces alone: no input, the tab's visibility once").toEqual({ input: [0, 0, 0, 0, 0, 0, 0], visibility: 1 });
    for (const face of still) face.unmount();
    expect(held()).toEqual({ input: [0, 0, 0, 0, 0, 0, 0], visibility: 0 });
  });

  it("wakes every resting face on one input", () => {
    const faces = ["7", "8"].map((id) => mountFace(() => ({ bot: { ...CHEF, id }, state: "idle" })));
    vi.advanceTimersByTime(120000);
    expect(faces.map((face) => face.state().classes.includes("mb-face--resting"))).toEqual([true, true]);
    input("keydown");
    expect(faces.map((face) => face.state().classes.includes("mb-face--resting"))).toEqual([false, false]);
    for (const face of faces) face.unmount();
  });

  it("rests a face mounted later a minute after its own start, not the tab's last input", () => {
    const first = mountFace(() => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(50000);
    const later = mountFace(() => ({ bot: { ...CHEF, id: "8" }, state: "idle" }));
    vi.advanceTimersByTime(10000);
    expect([first.state().classes.includes("mb-face--resting"), later.state().classes.includes("mb-face--resting")]).toEqual([true, false]);
    vi.advanceTimersByTime(50000);
    expect(later.state().classes).toContain("mb-face--resting");
    first.unmount();
    later.unmount();
  });
});
