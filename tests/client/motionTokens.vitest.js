import { afterEach, describe, expect, it, vi } from "vitest";

// One set of timings for every move in amazing mode (morph.js, P15): small moves, changes of place, the short change of
// place a person gets once they've made a move a few times, and the cross-fade that replaces travel under reduced
// motion, all on one easing. Room entry takes the short timing, with the cast appearing together, from the fourth room
// entry on this device, counted in the shell's choices kept on the device (shellPreferences.js, "mercbot.shell").
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The kit as a page loads it, with `stored` kept on the device; `kept` is the device's storage. */
async function loadedWith(stored) {
  const kept = new Map([["mercbot.shell", JSON.stringify(stored)]]);
  vi.stubGlobal("window", { localStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) } });
  vi.resetModules();
  const morph = await import("../../src/components/mercbot/morph.js");
  const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
  return { ...morph, shellPreferences, kept };
}

describe("the timings every move shares", () => {
  it("are a small move, a change of place, its short version and a cross-fade, on one easing", async () => {
    const { MOTION, EASE } = await import("../../src/components/mercbot/morph.js");
    expect([MOTION, EASE]).toEqual([{ small: 200, place: 560, placeShort: 360, fade: 120 }, "cubic-bezier(0.4, 0, 0.2, 1)"]);
  });

  it("give each kind of move its own duration", async () => {
    const { morphFrames } = await import("../../src/components/mercbot/morph.js");
    const box = { left: 0, top: 0, width: 40, height: 40 };
    const durations = ["small", "place", "placeShort"].map((kind) => morphFrames(box, box, { kind }).duration);
    expect(durations).toEqual([200, 560, 360]);
  });

  it("cross-fade in a moment in place of travel", async () => {
    const { fadeFrames } = await import("../../src/components/mercbot/morph.js");
    expect(fadeFrames()).toEqual({ duration: 120, frames: [{ opacity: 0, easing: "cubic-bezier(0.4, 0, 0.2, 1)" }, { opacity: 1 }] });
  });
});

describe("entering a room", () => {
  it("takes the whole change of place, the cast stepping in one by one, for the first three entries", async () => {
    const { roomEntryMotion } = await import("../../src/components/mercbot/morph.js");
    expect([1, 2, 3].map(roomEntryMotion)).toEqual(Array(3).fill({ kind: "place", duration: 560, together: false }));
  });

  it("takes the short version, the cast appearing together, from the fourth entry on", async () => {
    const { roomEntryMotion } = await import("../../src/components/mercbot/morph.js");
    expect([4, 5, 40].map(roomEntryMotion)).toEqual(Array(3).fill({ kind: "placeShort", duration: 360, together: true }));
  });

  it("counts each entry on this device, so the fourth is short", async () => {
    const { noteRoomEntry, roomEntryShort } = await loadedWith({});
    const entries = [noteRoomEntry(), noteRoomEntry(), noteRoomEntry()];
    expect([entries.map((entry) => entry.kind), roomEntryShort(), noteRoomEntry().kind, roomEntryShort()])
      .toEqual([["place", "place", "place"], false, "placeShort", true]);
  });

  it("keeps counting from what this device kept, and stops counting once entries are short", async () => {
    const { noteRoomEntry, roomEntryShort, shellPreferences } = await loadedWith({ roomEntries: 3 });
    noteRoomEntry();
    noteRoomEntry();
    expect([roomEntryShort(), shellPreferences.roomEntries]).toEqual([true, 4]);
  });

  it("starts the count again when what was kept isn't a count", async () => {
    const counts = [];
    for (const roomEntries of [-2, 1.5, "7", null]) counts.push((await loadedWith({ roomEntries })).shellPreferences.roomEntries);
    expect(counts).toEqual([0, 0, 0, 0]);
  });
});
