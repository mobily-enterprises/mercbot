import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { promiseSteps } from "./settle.js";

// The chat following its newest message glides there, unless the person asked for less motion
// (prefers-reduced-motion: reduce, docs/ui-style.md section 8): then it goes there at once. The browser's answer is a
// stand-in.
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: () => {}, onBeforeUnmount: () => {} }));
const { useChatScroll } = await import("../../src/components/mercbot/useChatScroll.js");
// Date.now, when a test stands in for it, is the real one again after the test, whatever happened in it.
afterEach(() => {
  vi.restoreAllMocks();
});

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

// Following stops only when the reader scrolls up themselves (useChatScroll's rule). A glide toward the newest message
// that is still on its way after its expected time (a long way on a phone) moves down, never up, so it never stops the
// following: the walk's phone saw the welcome's next messages arrive below the fold, behind the "new messages" arrow.
describe("the chat following its newest message on a slow glide", () => {
  const text = (id) => ({ id, kind: "text", role: "bot", authorBotId: "b1", body: { text: id } });

  it("keeps following when the glide is still moving down after its time, and stops when the reader scrolls up", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const now = vi.spyOn(Date, "now");
    now.mockReturnValue(0);
    const list = ref([text("1")]);
    const asked = [];
    const element = { scrollHeight: 3000, scrollTop: 1000, clientHeight: 600, scrollTo: (options) => asked.push(options.top) };
    const scroll = useChatScroll({ scroller: ref(element), column: ref(null), dock: ref(null), messages: () => list.value, status: () => "", me: () => "me" });
    scroll.scrollToBottom();
    // 2 s later the glide is still on its way down, short of the bottom.
    now.mockReturnValue(2000);
    element.scrollTop = 1800;
    scroll.updateScrollState();
    list.value = [...list.value, text("2")];
    await promiseSteps();
    expect([scroll.unseen.value, asked.length]).toEqual([0, 2]);
    // The reader scrolls up, after that glide: what arrives now waits behind the arrow.
    now.mockReturnValue(4000);
    element.scrollTop = 900;
    scroll.updateScrollState();
    list.value = [...list.value, text("3")];
    await promiseSteps();
    expect([scroll.unseen.value, asked.length]).toEqual([1, 2]);
  });
});
