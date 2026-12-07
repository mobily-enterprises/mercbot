import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// An idle face's glances (D-44, amended 2026-12-06): the gaze holds still between glances with nothing running, and
// each glance is one transition of the irises the face starts, timed as the glances always were: a glance left, back,
// right, up to one side, back, down and back, each taking 4% of the bot's own rhythm; the Builder ponders every 8
// seconds, turning its gaze slowly (12% of the rhythm) from one side to the other. None with reduced motion, none on a
// still face, none while the tab is hidden. After a minute with no input in the tab (pointer, key, touch, scroll, focus)
// an idle face rests, its eyes centred (the Builder's up to one side, as its still face), with no motion at all, and
// glances again on the next input; a bot doing something (thinking, working, attention) keeps its motion. The page's
// clock is the test's (fake timers).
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
  vi.unstubAllGlobals();
});

/** The person does something in the tab: an event of `type` reaches the page. */
const input = (type) => { for (const listener of page.input[type] || []) listener({ type }); };

/** The irises' place and its transition, each time it changes, over `ms` of the page's clock. */
function watchGaze(face, ms) {
  const seen = [];
  for (let at = 0; at <= ms; at += 10) {
    const style = face.state().gazeStyle;
    const shown = style ? `${style.transform} ${style.transition}` : "none";
    if (shown !== seen.at(-1)?.shown) seen.push({ at, shown });
    vi.advanceTimersByTime(10);
  }
  return seen.map(({ at, shown }) => `${at} ${shown}`);
}

describe("an idle face's glances (D-44)", () => {
  it("holds where its rhythm is, then glances down, back, left, back, right, up to one side and back, each in 4% of 17 seconds", () => {
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 17000)).toEqual([
      "0 translate(0%, 0%) none",
      "1940 translate(0%, 2.5%) transform 680ms ease-in-out",
      "3810 translate(0%, 0%) transform 680ms ease-in-out",
      "7380 translate(-3%, 0%) transform 680ms ease-in-out",
      "10100 translate(0%, 0%) transform 680ms ease-in-out",
      "12480 translate(3%, 0%) transform 680ms ease-in-out",
      "14860 translate(1%, -3%) transform 680ms ease-in-out",
      "16900 translate(0%, 0%) transform 680ms ease-in-out"
    ]);
    face.unmount();
  });

  it("ponders as the Builder: up to one side, turning in 0.96 seconds to the other at 38% of 8 seconds and back at 88%", () => {
    builderBotId.value = "7";
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 8000)).toEqual([
      "0 translate(-3%, -3%) none",
      "3040 translate(3%, -3.5%) transform 960ms ease-in-out",
      "7040 translate(-3%, -3%) transform 960ms ease-in-out"
    ]);
    face.unmount();
  });

  it("makes no glance for someone who asks for less motion", () => {
    reduced = true;
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    expect(watchGaze(face, 17000)).toEqual(["0 translate(0%, 0%) none"]);
    face.unmount();
  });

  it("makes no glance on a still face, nor while the face looks at you", async () => {
    const still = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle", still: true }));
    expect(watchGaze(still, 17000)).toEqual(["0 none"]);
    still.unmount();
    const props = reactive({ bot: CHEF, state: "hover" });
    const hover = bareMountChild(MercbotAvatar, () => props);
    expect(watchGaze(hover, 17000)).toEqual(["0 none"]);
    hover.unmount();
  });

  it("stops glancing while the tab is hidden and picks its rhythm up where it is when the tab shows again", () => {
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    page.visibilityState = "hidden";
    for (const listener of page.listeners) listener();
    expect(watchGaze(face, 17000)).toEqual(["0 translate(0%, 0%) none"]);
    page.visibilityState = "visible";
    for (const listener of page.listeners) listener();
    expect(watchGaze(face, 2000)).toEqual([
      "0 translate(0%, 0%) none",
      "1930 translate(0%, 2.5%) transform 680ms ease-in-out"
    ]);
    face.unmount();
  });

  it("starts its rhythm again once it no longer looks at you, as its glances always did", async () => {
    const props = reactive({ bot: CHEF, state: "hover" });
    const face = bareMountChild(MercbotAvatar, () => props);
    vi.advanceTimersByTime(2000);
    props.state = "idle";
    await nextTick();
    expect(watchGaze(face, 2000)).toEqual([
      "0 translate(0%, 0%) none",
      "1940 translate(0%, 2.5%) transform 680ms ease-in-out"
    ]);
    face.unmount();
  });
});

describe("an idle face rests when nobody is there (D-44)", () => {
  it("rests a minute after the last input, its eyes gliding to the centre, and makes no glance after", () => {
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(59000);
    expect(watchGaze(face, 3000)).toEqual([
      "0 translate(-3%, 0%) transform 680ms ease-in-out",
      "1000 translate(0%, 0%) transform 680ms ease-in-out"
    ]);
    expect(face.state().classes).toContain("mb-face--resting");
    expect(watchGaze(face, 60000)).toEqual(["0 translate(0%, 0%) transform 680ms ease-in-out"]);
    face.unmount();
  });

  it("glances again on the next input, from where its rhythm is", () => {
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(59000);
    watchGaze(face, 3000);
    watchGaze(face, 60000);
    expect(face.state().classes, "rested before the input").toContain("mb-face--resting");
    input("pointermove");
    expect(face.state().classes).not.toContain("mb-face--resting");
    expect(watchGaze(face, 1000)).toEqual([
      "0 translate(0%, 2.5%) transform 680ms ease-in-out",
      "790 translate(0%, 0%) transform 680ms ease-in-out"
    ]);
    face.unmount();
  });

  it("puts its rest off for a minute from each input: a key, a touch, a scroll, a focus, a click", () => {
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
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
    const face = bareMountChild(MercbotAvatar, () => ({ bot: CHEF, state: "idle" }));
    vi.advanceTimersByTime(59000);
    expect(watchGaze(face, 3000)).toEqual([
      "0 translate(-3%, -3%) transform 960ms ease-in-out",
      "40 translate(3%, -3.5%) transform 960ms ease-in-out",
      "1000 translate(-3%, -3%) transform 960ms ease-in-out"
    ]);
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
