import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computerKey, useComputerStream } from "../../src/components/mercbot/computerApi.js";

// A computer's live stream follows which bot's computer in which chat is shown, not the object naming it (the person,
// 1 Dec: the "Your turn" card's screen went black for a second or two each time the chat changed, as the timeline
// handed it a fresh copy of the same bot and the stream and screen started over).
const opened = [];
beforeEach(() => {
  opened.length = 0;
  vi.stubGlobal("EventSource", class {
    constructor(url) { this.url = url; opened.push(this); }
    addEventListener() {}
    close() { this.closed = true; }
  });
});
afterEach(() => vi.unstubAllGlobals());

describe("a computer's live stream", () => {
  it("stays open for a fresh copy of the same bot and chat, and starts over for another chat", async () => {
    const target = ref({ id: "7", chat: "12" });
    const scope = effectScope();
    scope.run(() => useComputerStream(target, ref(true)));
    target.value = { id: "7", chat: "12" };
    await nextTick();
    expect(opened.map((source) => [source.url, Boolean(source.closed)])).toEqual([[expect.stringContaining("/bots/7/computer/stream"), false]]);
    target.value = { id: "7", chat: "13" };
    await nextTick();
    expect(opened.map((source) => Boolean(source.closed))).toEqual([true, false]);
    scope.stop();
  });

  it("names a computer by its bot and chat", () => {
    expect(computerKey({ id: 7, chat: "12" })).toBe(computerKey({ id: "7", chat: 12 }));
    expect(computerKey({ id: "7", chat: "12" })).not.toBe(computerKey({ id: "7", chat: "13" }));
    expect(computerKey("7")).not.toBe(computerKey({ id: "7", chat: "12" }));
    expect(computerKey(null)).toBe("");
  });
});
