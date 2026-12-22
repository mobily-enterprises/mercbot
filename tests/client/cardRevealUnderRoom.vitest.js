import { afterEach, describe, expect, it, vi } from "vitest";
import { revealCard } from "../../src/components/mercbot/chatCardHost.js";

// A card opening in a room's chat (amazing mode; the browser walk, 22 Dec: the Room card at 1280×800 opened at y 213,
// its title and × under the room's picture, which the page shows down to y 308). Where it shows is measured as the page
// shows it: under the scroller's own band and under the header's bottom edge (the shell's card host measures it,
// `coveredTo`), whichever is lower, and over the dock. The scroller and the card are stand-ins with their boxes on the
// screen.

afterEach(() => vi.unstubAllGlobals());

/** A 1280×800 page: the scroller from `portTop` down, its band 64 px and the dock 200 px; the header down to `headerBottom`. */
function page({ portTop, headerBottom, cardTop, cardHeight }) {
  const scrolled = [];
  const port = {
    clientHeight: 800 - portTop,
    style: { overflowY: "auto", scrollPaddingTop: "64px", scrollPaddingBottom: "200px" },
    parentElement: null,
    getBoundingClientRect: () => ({ top: portTop, bottom: 800 }),
    scrollBy: (options) => scrolled.push(options.top)
  };
  const title = { focus: () => {} };
  const card = {
    offsetHeight: cardHeight,
    isConnected: true,
    parentElement: port,
    getBoundingClientRect: () => ({ top: cardTop, bottom: cardTop + cardHeight, height: cardHeight }),
    contains: () => false,
    querySelector: () => title
  };
  vi.stubGlobal("document", { activeElement: null });
  vi.stubGlobal("getComputedStyle", (element) => element.style);
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  return { card, scrolled, coveredTo: () => headerBottom };
}

describe("a card opening in a room's chat", () => {
  it("shows its top just under the room's picture where it's taller than the room left under it", () => {
    const { card, scrolled, coveredTo } = page({ portTop: 100, headerBottom: 308, cardTop: 213, cardHeight: 417 });
    revealCard(card, coveredTo);
    expect(scrolled).toEqual([213 - 308]);
  });

  it("shows whole, just under the picture, where it fits", () => {
    const { card, scrolled, coveredTo } = page({ portTop: 100, headerBottom: 308, cardTop: 250, cardHeight: 200 });
    revealCard(card, coveredTo);
    expect(scrolled).toEqual([250 - 308]);
  });

  it("goes up clear of the dock where its foot is under it", () => {
    const { card, scrolled, coveredTo } = page({ portTop: 108, headerBottom: 108, cardTop: 500, cardHeight: 200 });
    revealCard(card, coveredTo);
    expect(scrolled).toEqual([700 - 600]);
  });

  it("stays where it is when it already shows whole", () => {
    const { card, scrolled, coveredTo } = page({ portTop: 108, headerBottom: 108, cardTop: 300, cardHeight: 200 });
    revealCard(card, coveredTo);
    expect(scrolled).toEqual([]);
  });
});
