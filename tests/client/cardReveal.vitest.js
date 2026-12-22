import { afterEach, describe, expect, it, vi } from "vitest";
import { revealCard } from "../../src/components/mercbot/chatCardHost.js";

// A card opening in the chat (amazing mode; the browser walk, 22 Dec: a Room card opened half under the composer, the
// keyboard left on the sign that opened it): the keyboard goes to its title, unless a field of its own took it, and it
// is scrolled to show whole, clear of what floats over the chat (the scroller's scroll-padding: the composer's dock and
// its notices), or from its top where it's taller than the room there; again as it grows while it settles. The page,
// the scroller, the card and its growing are stand-ins.

let observers = [];
afterEach(() => {
  vi.unstubAllGlobals();
  observers = [];
});

/** The chat's scroller, `height` tall from the page's top, with the room the scroll-padding takes at its top and foot. */
function scroller(height, { top = 64, bottom = 200 } = {}) {
  return {
    clientHeight: height,
    style: { overflowY: "auto", scrollPaddingTop: `${top}px`, scrollPaddingBottom: `${bottom}px` },
    parentElement: null,
    getBoundingClientRect() { return { top: 0, bottom: this.clientHeight }; },
    scrollBy(options) { this.scrolls.push(options.top); },
    scrolls: []
  };
}

/** A card `height` tall in `port`, at the scroller's end (below its view), noting what took the keyboard. */
function standIn(port, height, { fieldFocused = false } = {}) {
  const page = { activeElement: null };
  const field = { name: "field" };
  const title = { name: "title", focus: vi.fn(() => { page.activeElement = title; }) };
  const card = {
    offsetHeight: height,
    isConnected: true,
    parentElement: { style: { overflowY: "visible" }, parentElement: port },
    // Below the view until scrolled: its top as far down as the scroller has scrolled up.
    getBoundingClientRect() {
      const top = 900 - port.scrolls.reduce((sum, by) => sum + by, 0);
      return { top, bottom: top + this.offsetHeight, height: this.offsetHeight };
    },
    contains: (node) => node === field || node === title,
    querySelector: () => title
  };
  if (fieldFocused) page.activeElement = field;
  vi.stubGlobal("document", page);
  vi.stubGlobal("getComputedStyle", (element) => element.style);
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(run) { this.run = run; this.on = false; observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  });
  return { card, title, page };
}
/** Nothing drawn over the chat. */
const OPEN = () => null;
/** Where the card's top and foot are on the page after its reveal. */
const placed = (card) => [card.getBoundingClientRect().top, card.getBoundingClientRect().bottom];
const grow = () => observers.filter((observer) => observer.on).forEach((observer) => observer.run());

describe("a card opening in the chat", () => {
  it("takes the keyboard to its title, without scrolling to it", () => {
    const { card, title, page } = standIn(scroller(800), 300);
    revealCard(card, OPEN);
    expect([page.activeElement?.name, title.focus.mock.calls[0][0]]).toEqual(["title", { preventScroll: true }]);
  });

  it("leaves the keyboard on a field of its own that took it", () => {
    const { card, page } = standIn(scroller(800), 300, { fieldFocused: true });
    revealCard(card, OPEN);
    expect(page.activeElement.name).toBe("field");
  });

  // A card that opens by itself (a low-credit card, While you were away) while the person writes never takes the
  // keyboard from them.
  it("leaves the keyboard in a field outside it that someone is writing in", () => {
    const { card, page } = standIn(scroller(800), 300);
    const composer = { tagName: "TEXTAREA", isContentEditable: false };
    page.activeElement = composer;
    revealCard(card, OPEN);
    expect(page.activeElement).toBe(composer);
  });

  it("is scrolled to show whole where it fits between the band and the dock, its foot on the dock", () => {
    const { card } = standIn(scroller(800), 400);
    revealCard(card, OPEN);
    expect(placed(card)).toEqual([200, 600]);
  });

  it("is scrolled to its top, under the band, where it's taller than the room between them", () => {
    const { card } = standIn(scroller(800), 600);
    revealCard(card, OPEN);
    expect(placed(card)[0]).toBe(64);
  });

  // The header over the chat changing size as a card opens (Mercbot's band and his big self, a room's picture and its
  // band): the chat changes size as the card is shown, and the card is shown again, from its top where it no longer fits.
  it("is shown again as the chat it's in changes size while it settles", () => {
    const port = scroller(800);
    const { card } = standIn(port, 300);
    revealCard(card, OPEN);
    const roomy = placed(card);
    port.clientHeight = 400;
    grow();
    expect([roomy, placed(card)[0]]).toEqual([[300, 600], 64]);
  });

  it("is shown again as it grows while it settles, and no longer once it's let go", () => {
    const port = scroller(800);
    const { card } = standIn(port, 200);
    const letGo = revealCard(card, OPEN);
    card.offsetHeight = 700;
    grow();
    const grown = placed(card)[0];
    letGo();
    card.offsetHeight = 300;
    grow();
    expect([grown, port.scrolls.length]).toEqual([64, 2]);
  });
});
