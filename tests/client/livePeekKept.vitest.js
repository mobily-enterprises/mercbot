import { beforeEach, describe, expect, it, vi } from "vitest";
import { rememberOpen, rememberedOpen } from "../../src/components/mercbot/livePeek.js";

// Which chats had their computer's small picture open (D-185, amended 2026-12-07) is kept in the tab for the latest 50
// only, so the list never grows with every chat opened in a long visit: the 51st forgets the oldest. The tab's session
// storage is a stand-in Map.
let kept = new Map();
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (key) => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => kept.set(key, String(value)) });
});

/** Chats "1" to "count" opened small, in turn. */
function openedSmall(count) {
  for (let chat = 1; chat <= count; chat += 1) rememberOpen(String(chat), true);
}

describe("the chats remembered with their small picture open", () => {
  it("are the latest 50: a 51st forgets the oldest", () => {
    openedSmall(51);
    expect([rememberedOpen("1"), rememberedOpen("2"), rememberedOpen("51")]).toEqual([false, true, true]);
  });

  it("are kept as 50 entries, the latest last", () => {
    openedSmall(51);
    const stored = JSON.parse(kept.get("mercbot.peek.open"));
    expect([stored.length, stored[0], stored.at(-1)]).toEqual([50, "2", "51"]);
  });

  it("keep a chat opened again as the latest, once", () => {
    openedSmall(50);
    rememberOpen("1", true);
    rememberOpen("51", true);
    expect([rememberedOpen("1"), rememberedOpen("2"), JSON.parse(kept.get("mercbot.peek.open")).length]).toEqual([true, false, 50]);
  });
});
