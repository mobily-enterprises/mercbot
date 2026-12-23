import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";

// Entering a room on a slow phone (plan item 14): the room's screen slot is drawn as Mercbot's flight into the room
// starts, and opening its computer's stream then (its ticket asked for, the stream connected) took a long frame out of
// the flight. So the slot asks for nothing until two frames after the moves playing a frame after it's drawn are over
// (morph.js movesPlayed), their landing frame left to them, or none played.

// The computer's state stream, noting what it was asked to follow (a chat id, or "" for nothing).
const computer = vi.hoisted(() => ({ followed: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref: live, watch } = await import("vue");
  return {
    computerKey: (chatId) => (chatId == null ? "" : String(chatId)),
    useComputerStream(chatIdRef, activeRef) {
      watch([chatIdRef, activeRef], ([chatId, active]) => computer.followed.push(active ? String(chatId) : ""), { immediate: true });
      return { state: live("asleep"), link: live({ status: "connecting", attempt: 1 }), error: live(""), start: live(null), heard: live(true), learned() {}, reconnect: () => {} };
    }
  };
});
// The moves playing: the flight, ended when the test says.
const moves = vi.hoisted(() => ({ playing: null, end: null }));
vi.mock("../../src/components/mercbot/morph.js", async (actual) => ({
  ...(await actual()),
  movesPlayed: () => moves.playing || Promise.resolve()
}));
// The chat's one live picture (sharedScreen.js), its state stream the stand-in above, followed while the slot is.
vi.mock("../../src/components/mercbot/sharedScreen.js", async () => {
  const { computed, ref: live, toValue } = await import("vue");
  const { useComputerStream } = await import("../../src/components/mercbot/computerApi.js");
  return {
    pageDocument: () => globalThis.document ?? null,
    useSharedScreen: (chatId, { active }) => ({ ...useComputerStream(computed(() => toValue(chatId)), computed(() => toValue(active))), shownIn: live("") })
  };
});
const { default: MercbotScreenSlot } = await import("../../src/components/mercbot/MercbotScreenSlot.vue");

// The page's frames, run when the test says.
let frames = [];
beforeEach(() => {
  computer.followed = [];
  moves.playing = null;
  frames = [];
  vi.stubGlobal("document", { hidden: false, addEventListener() {}, removeEventListener() {} });
  vi.stubGlobal("requestAnimationFrame", (callback) => frames.push(callback));
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
// Each test's slot goes once it's done, so none of its watchers hears the next test's frames.
const mounted = [];
afterEach(() => {
  for (const slot of mounted.splice(0)) slot.unmount();
  vi.unstubAllGlobals();
});

/** The next frame drawn, and what it set off. */
async function frame() {
  const due = frames;
  frames = [];
  for (const callback of due) callback(0);
  await Promise.resolve();
  await nextTick();
}

describe("the room's screen slot as the room is entered", () => {
  it("asks for its computer only once Mercbot's flight in has played", async () => {
    mounted.push(bareMountChild(MercbotScreenSlot, () => ({ chatId: "9" })));
    await nextTick();
    const drawn = computer.followed.at(-1);
    // The flight starts as the slot is drawn; the slot looks a frame later.
    moves.playing = new Promise((end) => { moves.end = end; });
    await frame();
    const flying = computer.followed.at(-1);
    moves.end();
    await moves.playing;
    // Its landing frame's callbacks, and the next frame's: then the one after.
    await frame();
    await frame();
    const landing = computer.followed.at(-1);
    await frame();
    expect([drawn, flying, landing, computer.followed.at(-1)]).toEqual(["", "", "", "9"]);
  });

  it("follows its computer four frames after it's drawn when nothing moves", async () => {
    mounted.push(bareMountChild(MercbotScreenSlot, () => ({ chatId: "9" })));
    await nextTick();
    const drawn = computer.followed.at(-1);
    await frame();
    await frame();
    await frame();
    const third = computer.followed.at(-1);
    await frame();
    expect([drawn, third, computer.followed.at(-1)]).toEqual(["", "", "9"]);
  });

  it("asks for no more frames once it's gone before the flight it waited for has played", async () => {
    const slot = bareMountChild(MercbotScreenSlot, () => ({ chatId: "9" }));
    await nextTick();
    moves.playing = new Promise((end) => { moves.end = end; });
    await frame();
    slot.unmount();
    moves.end();
    await moves.playing;
    await Promise.resolve();
    expect([frames.length, computer.followed.at(-1)]).toEqual([0, ""]);
  });
});
