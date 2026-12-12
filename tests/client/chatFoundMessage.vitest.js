import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// A message chosen in the search palette (useChatScroll.js showMessage): the chat scrolls it to the top, 64px under the
// chat's header, never past the chat's start, and rings it (mb-timeline__item--found) for 2 seconds. There's no DOM:
// the chat and the message are stand-ins that say where they are, as the browser's do; the clock is the test's.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: () => {}, onBeforeUnmount: () => {} }));
const { useChatScroll } = await import("../../src/components/mercbot/useChatScroll.js");

const FOUND = "mb-timeline__item--found";
afterEach(() => {
  vi.useRealTimers();
});

/** The chat scrolled `scrollTop` down, its top at 100px on the page, holding message 42 at `messageTop` on the page. */
function chatWith({ scrollTop = 1000, messageTop = 500 } = {}) {
  vi.stubGlobal("CSS", { escape: (text) => text });
  const classes = new Set(["mb-timeline__item"]);
  const message = {
    classList: { add: (name) => classes.add(name), remove: (name) => classes.delete(name) },
    offsetWidth: 640,
    getBoundingClientRect: () => ({ top: messageTop })
  };
  const scrolled = [];
  const scroller = { scrollTop, getBoundingClientRect: () => ({ top: 100 }), scrollTo: (options) => scrolled.push(options) };
  const column = { querySelector: (selector) => (selector === "[data-message-id=\"42\"]" ? message : null) };
  const chat = useChatScroll({ scroller: ref(scroller), column: ref(column), dock: ref(null), messages: () => [], status: () => "", me: () => "1" });
  return { chat, scrolled, ringed: () => classes.has(FOUND) };
}

describe("a message chosen in the search palette", () => {
  it("is scrolled to 64px under the chat's header", () => {
    const { chat, scrolled } = chatWith();
    chat.showMessage("42");
    expect(scrolled).toEqual([{ top: 1336 }]);
  });

  it("near the chat's start, is scrolled to the start", () => {
    const { chat, scrolled } = chatWith({ scrollTop: 0, messageTop: 130 });
    chat.showMessage("42");
    expect(scrolled).toEqual([{ top: 0 }]);
  });

  it("is ringed for 2 seconds", async () => {
    vi.useFakeTimers();
    const { chat, ringed } = chatWith();
    chat.showMessage("42");
    const seen = [ringed()];
    await vi.advanceTimersByTimeAsync(1999);
    seen.push(ringed());
    await vi.advanceTimersByTimeAsync(1);
    seen.push(ringed());
    expect(seen).toEqual([true, true, false]);
  });

  it("not in the chat, leaves it where it is", () => {
    const { chat, scrolled, ringed } = chatWith();
    chat.showMessage("43");
    expect([scrolled, ringed()]).toEqual([[], false]);
  });
});
