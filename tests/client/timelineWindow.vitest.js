import { nextTick, reactive, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A chat's first draw, newest first (plan item 14; timelineWindow.js): a chat drawn for the first time shows its newest
// 12 items, and the older ones go in above them 3 a frame, from the frame after the third one's moves (Mercbot's flight
// into a room) have landed; anything that needs every message on the page (a place kept to come back
// to, a message jumped to, Find in chat) draws them all at once.

// The moves playing: one the test ends, or none.
const moves = vi.hoisted(() => ({ playing: null, end: null }));
vi.mock("../../src/components/mercbot/morph.js", async (actual) => ({
  ...(await actual()),
  movesPlayed: () => moves.playing || Promise.resolve()
}));

let frames = [];
beforeEach(() => {
  moves.playing = null;
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => vi.unstubAllGlobals());
const { TIMELINE_WAITING_KEY, useTimelineWindow } = await import("../../src/components/mercbot/timelineWindow.js");

/** The next `count` frames drawn, and what they set off. */
async function draw(count = 1) {
  for (let frame = 0; frame < count; frame += 1) {
    const due = frames;
    frames = [];
    for (const callback of due) callback(0);
    await Promise.resolve();
    await nextTick();
  }
}

const said = (count, from = 1) => Array.from({ length: count }, (_, at) => ({ id: String(from + at) }));

/** A timeline's window over `page.items` in `page.chat`, drawn whole while `page.whole`; the ids it shows. */
function timeline(page) {
  let window = null;
  bareMount({ setup() { window = useTimelineWindow({ items: () => page.items, chat: () => page.chat, whole: () => page.whole }); return () => null; } });
  return () => window.shown.value.map((item) => item.id);
}

/** A timeline's window as `timeline` makes it, under a chat panel that keeps `waiting` at what the window tells it. */
function timelineTelling(page, waiting) {
  let window = null;
  const panel = { install: (app) => app.provide(TIMELINE_WAITING_KEY, (count) => { waiting.value = count; }) };
  const mounted = bareMount({ setup() { window = useTimelineWindow({ items: () => page.items, chat: () => page.chat, whole: () => page.whole }); return () => null; } }, {}, [panel]);
  return { shown: () => window.shown.value.length, unmount: mounted.unmount };
}

describe("a chat's timeline, newest first", () => {
  it("draws a chat's newest 12 first, and the older ones 3 a frame from the fifth frame on", async () => {
    const page = reactive({ chat: "7", items: said(30), whole: false });
    const shown = timeline(page);
    const first = shown();
    await draw(4);
    const waiting = shown().length;
    await draw(1);
    const fifth = shown().length;
    await draw(1);
    const sixth = shown().length;
    await draw(10);
    expect([first, waiting, fifth, sixth, shown().length]).toEqual([said(12, 19).map((item) => item.id), 12, 15, 18, 30]);
  });

  it("puts the older ones in only once Mercbot's flight has landed", async () => {
    moves.playing = new Promise((end) => { moves.end = end; });
    const page = reactive({ chat: "7", items: said(30), whole: false });
    const shown = timeline(page);
    await draw(6);
    const flying = shown().length;
    moves.end();
    await moves.playing;
    await nextTick();
    // Its landing frame's callbacks, then the next frame's.
    await draw(1);
    const landing = shown().length;
    await draw(1);
    expect([flying, landing, shown().length]).toEqual([12, 12, 15]);
  });

  it("draws every message at once when the whole chat is needed", async () => {
    const page = reactive({ chat: "7", items: said(30), whole: false });
    const shown = timeline(page);
    page.whole = true;
    await nextTick();
    expect(shown().length).toBe(30);
  });

  it("draws another chat newest first too, and a chat with few messages whole", async () => {
    const page = reactive({ chat: "7", items: said(5), whole: false });
    const shown = timeline(page);
    const few = shown().length;
    Object.assign(page, { chat: "8", items: said(40, 100) });
    await nextTick();
    expect([few, shown()[0], shown().length]).toEqual([5, "128", 12]);
  });

  it("tells its chat panel how many of its oldest still wait, so the panel reads no older page meanwhile", async () => {
    const page = reactive({ chat: "7", items: said(30), whole: false });
    const waiting = ref(-1);
    const window = timelineTelling(page, waiting);
    await nextTick();
    const first = [window.shown(), waiting.value];
    await draw(5);
    const fifth = [window.shown(), waiting.value];
    await draw(10);
    const all = [window.shown(), waiting.value];
    page.items = [...page.items, ...said(5, 31)];
    await nextTick();
    const more = [window.shown(), waiting.value];
    window.unmount();
    expect({ first, fifth, all, more, gone: waiting.value }).toEqual({ first: [12, 18], fifth: [15, 15], all: [30, 0], more: [35, 0], gone: 0 });
  });
});
