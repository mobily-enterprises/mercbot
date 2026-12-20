import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rememberWayBack, takeWayBack } from "../../src/components/mercbot/signInReturn.js";

// Where a sign-in that takes the tab (on a phone, D-110) comes back to: Connect apps on its app, where the person was;
// or, started from a bot's connect card, that card's chat. Bug 88: signed in from a Gmail card in a chat the address
// didn't name, the person came back to the list's first chat, an unrelated one.
let kept;
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("sessionStorage", {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => kept.set(key, String(value)),
    removeItem: (key) => kept.delete(key)
  });
  vi.stubGlobal("window", { location: { pathname: "/w/rossi", search: "?member=bot:7" }, sessionStorage: globalThis.sessionStorage });
});
afterEach(() => vi.unstubAllGlobals());

describe("a sign-in's way back", () => {
  it("from Connect apps, is where the person was, with Connect apps open on its app", () => {
    rememberWayBack("gmail");
    expect(takeWayBack()).toBe("/w/rossi?member=bot%3A7&connect=gmail");
  });

  it("from a bot's connect card, is that card's chat, named, so the shell opens it", () => {
    rememberWayBack("gmail", "8");
    expect(takeWayBack()).toBe("/w/rossi?chat=8");
  });
});
