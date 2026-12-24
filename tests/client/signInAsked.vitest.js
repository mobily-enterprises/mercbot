import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberSignInAsked, takeSignInAsked } from "../../src/components/mercbot/signInReturn.js";

// The sign-in this browser's Mercbot asked for (an app's Connect, openSignIn): /connect starts at once only for that
// one, taken once and only for a short while, so a link to /connect someone else sent waits on the person's Continue
// (connectPage.vitest.js). Local storage is a stand-in; the clock is the test's.
function storage() {
  const kept = new Map();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) }
  });
}

const GMAIL = { plugin: "gmail", home: "team", account: "8" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the sign-in this browser asked for", () => {
  it("is the one asked for, once", () => {
    storage();
    rememberSignInAsked(GMAIL);
    expect([takeSignInAsked(GMAIL), takeSignInAsked(GMAIL)]).toEqual([true, false]);
  });

  it("is never another account's, another home's or another app's", () => {
    storage();
    const answers = [];
    for (const other of [{ ...GMAIL, account: "9" }, { ...GMAIL, home: "other" }, { ...GMAIL, plugin: "google-drive" }, { ...GMAIL, account: "" }]) {
      rememberSignInAsked(GMAIL);
      answers.push(takeSignInAsked(other));
    }
    expect(answers).toEqual([false, false, false, false]);
  });

  it("is never one asked for two minutes ago", () => {
    storage();
    vi.useFakeTimers({ now: new Date("2026-12-23T10:00:00Z") });
    rememberSignInAsked(GMAIL);
    vi.setSystemTime(new Date("2026-12-23T10:01:59.999Z"));
    const within = takeSignInAsked(GMAIL);
    rememberSignInAsked(GMAIL);
    vi.setSystemTime(new Date("2026-12-23T10:04:00Z"));
    expect([within, takeSignInAsked(GMAIL)]).toEqual([true, false]);
  });

  it("is none where the browser keeps no local storage", () => {
    vi.stubGlobal("window", {});
    rememberSignInAsked(GMAIL);
    expect(takeSignInAsked(GMAIL)).toBe(false);
  });
});
