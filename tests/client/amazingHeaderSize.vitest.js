import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, provide, ref } from "vue";
import { bareMount } from "./bareMount.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";

// Amazing mode's Mercbot is big while the chat isn't in use (D-322): half the screen in the person's own chat, the short
// band while they type or scroll, and big again ten seconds after they stop; a room always shows its place.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };

// The page it listens to (the pointer, typing, scrolling), with no chat scroller or composer to find, and a hidden tab, so no
// idle expression plays meanwhile. Each header is unmounted as the test ends, before the page goes: its idle timer, seconds
// long, would otherwise fire once the file's page is gone (a ReferenceError for `document`, in whichever file runs next).
const mounted = [];
const header = (props) => {
  const one = bareMount(MercbotAmazingHeader, props);
  mounted.push(one);
  return one;
};
beforeEach(() => {
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("document", { hidden: true, querySelector: () => null });
});
afterEach(() => {
  for (const one of mounted.splice(0)) one.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the size of amazing mode's Mercbot", () => {
  it("is big until the chat is used, the band while it is, and big again ten seconds after it stops", () => {
    vi.useFakeTimers();
    const { setup } = header({ bot: BOT });
    const sizes = [setup.big];
    setup.used();
    sizes.push(setup.big);
    vi.advanceTimersByTime(9000);
    setup.used();
    vi.advanceTimersByTime(9000);
    sizes.push(setup.big);
    vi.advanceTimersByTime(1000);
    sizes.push(setup.big);
    expect(sizes).toEqual([true, false, false, true]);
  });

  it("is the band on a short screen or a phone on its side, where half the screen would leave the chat no room", () => {
    const { setup } = header({ bot: BOT });
    const sizes = [];
    for (const [width, height] of [[360, 640], [640, 360], [1280, 520], [1280, 800]]) {
      Object.assign(window, { innerWidth: width, innerHeight: height });
      setup.measure();
      sizes.push(setup.big);
    }
    expect(sizes).toEqual([true, false, false, true]);
  });

  it("is the band while a card is open in his chat, so the card has the room under him (a phone's 360 by 640 included)", () => {
    const cardsShown = ref(1);
    let header = null;
    mounted.push(bareMount({
      setup() {
        provide(CHAT_CARD_HOST_KEY, { cardsShown });
        return () => h(MercbotAmazingHeader, { bot: BOT, ref: (found) => { if (found) header = found.$; } });
      }
    }));
    const state = () => header.setupState;
    const sizes = [state().big];
    cardsShown.value = 0;
    sizes.push(state().big);
    expect(sizes).toEqual([false, true]);
  });

  it("is never big in a room, whose place takes the top", () => {
    const { setup } = header({ bot: BOT, room: { id: "4", people: [], bots: [] }, roomTitle: "Kitchen" });
    expect(setup.big).toBe(false);
  });
});
