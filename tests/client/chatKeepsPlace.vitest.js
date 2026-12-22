import { nextTick, reactive, ref, watch } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Reading back through a chat, the reader's place holds as Mercbot's header above it changes size (amazing mode, plan item
// 14; the owner: "tricky if the human decides to just scroll"): what's on the screen stays exactly where it was, the
// chat's scroll moved by as much as its top edge, in the same task as the change, before the frame is drawn. At the
// chat's end it stays at the end, and a change of place (another room) has nothing to keep.
const { keptInPlace } = await import("../../src/components/mercbot/useChatScroll.js");
const { useHeaderResize } = await import("../../src/components/mercbot/useHeaderResize.js");

beforeEach(() => vi.stubGlobal("Element", class {}));
afterEach(() => vi.unstubAllGlobals());

/**
 * The header in `page.look` at `page.place`, over a chat scrolled `scrollTop` down whose top edge follows the header's
 * size as drawn: the new size is drawn once the page has changed (a post-flush watcher, as the DOM is).
 */
function chatUnder({ scrollTop }) {
  const page = reactive({ look: "big", place: "own" });
  const drawn = { look: "big" };
  const scroller = {
    scrollTop, scrollHeight: 4000, clientHeight: 500,
    getBoundingClientRect: () => ({ top: drawn.look === "big" ? 400 : 108 })
  };
  vi.stubGlobal("document", { querySelector: (selector) => (selector === ".mb-chat__scroller" ? scroller : null) });
  const header = ref(Object.assign(new globalThis.Element(), { querySelectorAll: () => [] }));
  bareMount({
    setup() {
      watch(() => page.look, (look) => { drawn.look = look; }, { flush: "post" });
      useHeaderResize({ header, look: () => page.look, place: () => page.place, inRoom: () => false, reduced: () => false });
      return () => null;
    }
  });
  return { page, scroller };
}

describe("the reader's place as Mercbot's header changes size", () => {
  it("moves the scroll by as much as the chat's top edge, never above the chat's start", () => {
    expect([keptInPlace(600, 164, 400), keptInPlace(600, 400, 164), keptInPlace(100, 400, 164)]).toEqual([836, 364, 0]);
  });

  it("holds what the person reads back on the screen as he shrinks to his band and grows back", async () => {
    const { page, scroller } = chatUnder({ scrollTop: 600 });
    page.look = "band";
    await nextTick();
    const shrunk = scroller.scrollTop;
    page.look = "big";
    await nextTick();
    expect([shrunk, scroller.scrollTop]).toEqual([308, 600]);
  });

  it("leaves a chat at its end at its end, and a change of place alone", async () => {
    const atEnd = chatUnder({ scrollTop: 3500 });
    atEnd.page.look = "band";
    await nextTick();
    const away = chatUnder({ scrollTop: 600 });
    Object.assign(away.page, { look: "band", place: "room:4" });
    await nextTick();
    expect([atEnd.scroller.scrollTop, away.scroller.scrollTop]).toEqual([3500, 600]);
  });
});
