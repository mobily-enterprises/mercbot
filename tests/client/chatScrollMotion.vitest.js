import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// The chat following its newest message glides there, unless the person asked for less motion
// (prefers-reduced-motion: reduce, docs/ui-style.md section 8): then it goes there at once. The browser's answer is a
// stand-in.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: () => {}, onBeforeUnmount: () => {} }));
const { useChatScroll } = await import("../../src/components/mercbot/useChatScroll.js");

afterEach(() => vi.unstubAllGlobals());

/** How the chat went to its newest message, with the browser saying whether less motion was asked for. */
function scrolledWith(reduce) {
  vi.stubGlobal("window", { matchMedia: (query) => ({ matches: reduce && query === "(prefers-reduced-motion: reduce)" }) });
  const asked = [];
  const scroller = ref({ scrollHeight: 900, scrollTo: (options) => asked.push(options.behavior) });
  const chat = useChatScroll({ scroller, column: ref(null), dock: ref(null), messages: () => [], status: () => "", me: () => "1" });
  chat.scrollToBottom();
  return asked;
}

describe("the chat going to its newest message", () => {
  it("glides there", () => {
    expect(scrolledWith(false)).toEqual(["smooth"]);
  });

  it("goes there at once for someone who asked for less motion", () => {
    expect(scrolledWith(true)).toEqual(["auto"]);
  });
});
