import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Mercbot's size never changes mid-scroll (P17, plan item 14; the owner, 21 Dec 2026: "tricky if the human decides to just
// scroll"): in his own chat he becomes the band once the person's scrolling back stands still (150 ms with no scroll and
// no finger on the screen), and big again ten seconds after the last of it, the chat at its end and nothing typed. Every
// scroll of the chat (a wheel, a drag, the chat still gliding after a flick) starts the ten seconds again, a finger still
// on the screen holds them, and a scroll that isn't the person's never makes him the band.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };

let listeners = {};
const fire = (type, event = {}) => { for (const listener of listeners[type] || []) listener({ type, ...event }); };
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  listeners = {};
  vi.stubGlobal("window", {
    innerWidth: 1280, innerHeight: 800,
    addEventListener: (type, listener) => { listeners[type] = [...(listeners[type] || []), listener]; },
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false })
  });
  vi.stubGlobal("Element", class {});
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The chat, at its end: a scroll's target, and what the header reads to know it's at rest. */
function page() {
  const scroller = Object.assign(new globalThis.Element(), {
    closest(wanted) { return wanted === ".mb-chat__scroller" ? this : null; }, scrollHeight: 2000, clientHeight: 500, scrollTop: 1500
  });
  vi.stubGlobal("document", { hidden: true, querySelector: (selector) => (selector.includes("mb-chat__scroller") ? scroller : null) });
  const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT, ownChat: "3" });
  return { setup, scroller };
}

describe("Mercbot big again only at rest", () => {
  it("becomes the band once the chat stands still, stays it while the chat keeps scrolling, and is big ten seconds after it stops", () => {
    const { setup, scroller } = page();
    fire("wheel", { target: scroller });
    const moving = setup.big;
    vi.advanceTimersByTime(150);
    const sizes = [setup.big];
    // The chat still gliding after the gesture: scrolls, but no wheel or touch.
    for (let at = 0; at < 4; at += 1) {
      vi.advanceTimersByTime(4000);
      fire("scroll", { target: scroller });
    }
    sizes.push(setup.big);
    vi.advanceTimersByTime(9999);
    sizes.push(setup.big);
    vi.advanceTimersByTime(1);
    expect([moving, ...sizes, setup.big]).toEqual([true, false, false, false, true]);
  });

  it("changes size neither way while a finger is still on the screen", () => {
    const { setup, scroller } = page();
    fire("touchstart", { touches: [{}] });
    fire("touchmove", { target: scroller });
    vi.advanceTimersByTime(5000);
    const dragging = setup.big;
    fire("touchend", { touches: [] });
    vi.advanceTimersByTime(150);
    const lifted = setup.big;
    fire("touchstart", { touches: [{}] });
    vi.advanceTimersByTime(25000);
    const held = setup.big;
    fire("touchend", { touches: [] });
    vi.advanceTimersByTime(10000);
    expect([dragging, lifted, held, setup.big]).toEqual([true, false, false, true]);
  });

  it("isn't made the band by a scroll that isn't the person's", () => {
    const { setup, scroller } = page();
    fire("scroll", { target: scroller });
    expect(setup.big).toBe(true);
  });
});
