import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// Entering a room on a slow phone (plan item 14): the way in is doors first, so the room's messages land behind them.
// The header takes the room (its picture, its doors opening, Mercbot's flight in) once the chat's messages are here and
// drawn, or 250 ms after the chat changed, whichever comes first, so a slow network never holds the doors shut; a room
// whose messages are already here goes in without waiting.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };
const ROOM = { id: "7", title: "Launch party", members: [], bots: [] };

// The page's frames, drawn when the test says; its tab shown.
let frames = [];
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  frames = [];
  vi.stubGlobal("window", { addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", { hidden: false, querySelector: () => null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The next `count` frames drawn. */
async function draw(count = 2) {
  for (let frame = 0; frame < count; frame += 1) {
    const due = frames;
    frames = [];
    for (const callback of due) callback(0);
    await nextTick();
  }
}

/** The header in Mercbot's own chat, its messages here; `enter(read)` opens the room, its messages here or not yet. */
async function header() {
  const props = reactive({ bot: BOT, room: null, ownChat: "3", chatRead: true });
  const { state } = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
  await nextTick();
  return {
    props,
    shown: () => state().shownRoom?.id || "",
    async enter(read) {
      Object.assign(props, { room: ROOM, ownChat: "", chatRead: read });
      await nextTick();
    }
  };
}

describe("a room's way in, as its messages come", () => {
  it("waits for the room's messages, and goes in the frame after they're drawn", async () => {
    const { props, shown, enter } = await header();
    await enter(false);
    await draw(3);
    vi.advanceTimersByTime(200);
    await draw(3);
    const waiting = shown();
    props.chatRead = true;
    await nextTick();
    await Promise.resolve();
    await draw(1);
    const drawing = shown();
    await draw(1);
    expect([waiting, drawing, shown()]).toEqual(["", "", "7"]);
  });

  it("never waits longer than 250 ms for them", async () => {
    const { shown, enter } = await header();
    await enter(false);
    vi.advanceTimersByTime(249);
    await Promise.resolve();
    await draw(3);
    const before = shown();
    vi.advanceTimersByTime(1);
    await Promise.resolve();
    await draw(2);
    expect([before, shown()]).toEqual(["", "7"]);
  });

  it("goes in without waiting when they're already here", async () => {
    const { shown, enter } = await header();
    await enter(true);
    await Promise.resolve();
    await draw(2);
    expect(shown()).toBe("7");
  });
});
