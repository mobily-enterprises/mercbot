import { describe, expect, it, vi } from "vitest";
import { copiedText, enterLandscapeFullScreen, isPhone, leaveLandscapeFullScreen, watchElementVisible } from "../../src/browser.js";
import { promiseSteps } from "./settle.js";

// What Mercbot reads from the browser (src/browser.js), each probe on a stand-in window, screen and document: whether
// this is a phone, whether an element is in view, what the person copied, and a live view's sideways full screen, each
// where the browser can and doing nothing where it can't.

describe("isPhone", () => {
  /** isPhone on a screen `width` × `height` whose pointer is coarse or fine: its answer and the queries it asked. */
  function phone(pointer, width, height) {
    const asked = [];
    vi.stubGlobal("window", {
      matchMedia: (query) => {
        asked.push(query);
        return { matches: query === "(pointer: coarse)" && pointer === "coarse" };
      },
      screen: { width, height }
    });
    return [isPhone(), asked];
  }

  it("is a touch screen whose shorter side is under 600 pixels, held upright", () => {
    expect(phone("coarse", 390, 844)).toEqual([true, ["(pointer: coarse)"]]);
  });

  it("is a touch screen whose shorter side is under 600 pixels, held sideways", () => {
    expect(phone("coarse", 844, 390)[0]).toBe(true);
  });

  it("isn't a touch screen whose shorter side is 600 pixels or more, as a tablet's", () => {
    expect([phone("coarse", 600, 960)[0], phone("coarse", 1280, 800)[0]]).toEqual([false, false]);
  });

  it("isn't a small screen with a mouse", () => {
    expect(phone("fine", 390, 844)[0]).toBe(false);
  });

  it("isn't anything where the browser has no matchMedia", () => {
    vi.stubGlobal("window", { screen: { width: 390, height: 844 } });
    expect(isPhone()).toBe(false);
  });
});

describe("watchElementVisible", () => {
  it("counts an element as visible at once where the browser can't tell, and its stop does nothing", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const seen = [];
    const stop = watchElementVisible({}, (visible) => seen.push(visible));
    expect([seen, stop()]).toEqual([[true], undefined]);
  });

  it("tells when the element scrolls in and out of view, until stopped", () => {
    const observers = [];
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback) {
        Object.assign(this, { callback, observed: [], disconnected: false });
        observers.push(this);
      }

      observe(element) { this.observed.push(element); }

      disconnect() { this.disconnected = true; }
    });
    const element = { id: "message" };
    const seen = [];
    const stop = watchElementVisible(element, (visible) => seen.push(visible));
    const [observer] = observers;
    observer.callback([{ isIntersecting: false }, { isIntersecting: true }]);
    observer.callback([{ isIntersecting: false }]);
    stop();
    expect([seen, observer.observed, observer.disconnected]).toEqual([[true, false], [element], true]);
  });
});

describe("the landscape full screen", () => {
  /** A stand-in screen and document; `full` is the element already full screen, if any. Calls are kept in `calls`. */
  function browser({ full = null, lock = true, unlock = true } = {}) {
    const calls = [];
    const orientation = {
      ...(lock ? { lock: (to) => calls.push(["lock", to]) } : {}),
      ...(unlock ? { unlock: () => calls.push(["unlock"]) } : {})
    };
    vi.stubGlobal("window", { screen: { orientation } });
    vi.stubGlobal("document", { fullscreenElement: full, exitFullscreen: async () => calls.push(["exitFullscreen"]) });
    return calls;
  }

  /** An element that can go full screen, its request kept in `calls`; `refuses` makes the browser say no. */
  const element = (calls, refuses = false) => ({
    requestFullscreen: async (options) => {
      calls.push(["requestFullscreen", options]);
      if (refuses) throw new Error("Permissions check failed");
    }
  });

  it("shows the element full screen with the browser's bars hidden, then turns the screen sideways", async () => {
    const calls = browser();
    enterLandscapeFullScreen(element(calls));
    await promiseSteps();
    expect(calls).toEqual([["requestFullscreen", { navigationUI: "hide" }], ["lock", "landscape"]]);
  });

  it("shows the element full screen where the browser can't turn the screen", async () => {
    const calls = browser({ lock: false });
    enterLandscapeFullScreen(element(calls));
    await promiseSteps();
    expect(calls).toEqual([["requestFullscreen", { navigationUI: "hide" }]]);
  });

  it("doesn't turn the screen when the browser refuses full screen, and says nothing", async () => {
    const calls = browser();
    enterLandscapeFullScreen(element(calls, true));
    await promiseSteps();
    expect(calls).toEqual([["requestFullscreen", { navigationUI: "hide" }]]);
  });

  it("does nothing where the element can't go full screen, as on an iPhone", () => {
    const calls = browser();
    enterLandscapeFullScreen({});
    expect(calls).toEqual([]);
  });

  it("does nothing when something is already full screen", () => {
    const calls = browser({ full: { id: "other" } });
    enterLandscapeFullScreen(element(calls));
    expect(calls).toEqual([]);
  });

  it("on leaving, lets the screen turn freely and leaves full screen", async () => {
    const calls = browser({ full: { id: "view" } });
    leaveLandscapeFullScreen();
    await promiseSteps();
    expect(calls).toEqual([["unlock"], ["exitFullscreen"]]);
  });

  it("on leaving when nothing is full screen, only lets the screen turn freely", () => {
    const calls = browser();
    leaveLandscapeFullScreen();
    expect(calls).toEqual([["unlock"]]);
  });

  it("on leaving where the browser can't turn the screen, only leaves full screen", async () => {
    const calls = browser({ full: { id: "view" }, unlock: false });
    leaveLandscapeFullScreen();
    await promiseSteps();
    expect(calls).toEqual([["exitFullscreen"]]);
  });
});

describe("copiedText", () => {
  it("is the text the person copied", async () => {
    vi.stubGlobal("navigator", { clipboard: { readText: async () => "copied words" } });
    expect(await copiedText()).toBe("copied words");
  });

  it("is null where the browser has no clipboard to read, as on a page not served over HTTPS", async () => {
    vi.stubGlobal("navigator", {});
    expect(await copiedText()).toBeNull();
  });

  it("is null where the browser can't read text from its clipboard", async () => {
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => {} } });
    expect(await copiedText()).toBeNull();
  });

  it("is null when the browser refuses to read the clipboard, and says nothing", async () => {
    vi.stubGlobal("navigator", { clipboard: { readText: async () => { throw new DOMException("Read permission denied.", "NotAllowedError"); } } });
    expect(await copiedText()).toBeNull();
  });
});
