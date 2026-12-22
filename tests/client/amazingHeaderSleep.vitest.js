import { h, nextTick, provide, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount, bareMountChild } from "./bareMount.js";

// Amazing mode's Mercbot sleeps (P17; D-331): after 30 seconds with no input he falls asleep, eyes closed, never while he
// answers and never within 30 seconds of his newest message, and the next input or a call wakes him with a stretch. His
// big size comes back only once the chat is at its end and nothing is being typed. A den shows its bot as it is.
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
const { BACK_AFTER_AWAY_KEY } = await import("../../src/components/mercbot/useWhileAway.js");
const BOT = { id: "1", name: "Mercbot", color: "#FD690F", shape: "mercbot" };

// The page: its listeners by type, the chat's scroller and the composer, and a hidden tab, so no idle expression plays.
let page = null;
function fire(type, target = null) {
  for (const listener of page.listeners[type] || []) listener({ type, target });
}
beforeEach(() => {
  vi.useFakeTimers({ now: 1_000_000 });
  page = { listeners: {}, scroller: null, composer: null };
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => { page.listeners[type] = [...(page.listeners[type] || []), listener]; },
    removeEventListener: (type, listener) => { page.listeners[type] = (page.listeners[type] || []).filter((entry) => entry !== listener); },
    matchMedia: () => ({ matches: false })
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", {
    hidden: true,
    querySelector: (selector) => (selector.includes("mb-chat__scroller") ? page.scroller : selector.includes("textarea") ? page.composer : null)
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("amazing mode's Mercbot asleep", () => {
  it("falls asleep 30 seconds after the last input, eyes closed", () => {
    const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT });
    vi.advanceTimersByTime(20000);
    fire("pointermove", null);
    vi.advanceTimersByTime(29000);
    const before = setup.asleep;
    vi.advanceTimersByTime(1000);
    expect([before, setup.asleep, setup.eyes]).toEqual([false, true, "closed"]);
  });

  it("is asleep as the page opens after time away (While you were away), his last message an old one, and the first touch wakes him with a stretch", async () => {
    let header = null;
    const props = reactive({ bot: BOT, lastBotMessageAt: null });
    bareMount({
      setup() {
        provide(BACK_AFTER_AWAY_KEY, true);
        return () => h(MercbotAmazingHeader, { ...props, ref: (found) => { if (found) header = found.$; } });
      }
    });
    props.lastBotMessageAt = Date.now() - 9 * 60 * 60 * 1000;
    await nextTick();
    const before = [header.setupState.asleep, header.setupState.eyes];
    fire("pointerdown", null);
    expect([before, header.setupState.asleep, header.setupState.move]).toEqual([[true, "closed"], false, "stretch"]);
  });

  it("stays asleep after time away as a card opening takes the keyboard (its title, which only the page focuses), and wakes as the person tabs on", async () => {
    // The DOM's Element, for the focus's target: the card's title (tabindex -1), then a button the person tabbed to.
    class Element {
      constructor(tabindex) { this.tabindex = tabindex; }
      closest(selector) { return selector === '[tabindex="-1"]' && this.tabindex === "-1" ? this : null; }
    }
    vi.stubGlobal("Element", Element);
    let header = null;
    bareMount({
      setup() {
        provide(BACK_AFTER_AWAY_KEY, true);
        return () => h(MercbotAmazingHeader, { bot: BOT, ref: (found) => { if (found) header = found.$; } });
      }
    });
    await nextTick();
    fire("focusin", new Element("-1"));
    const cardOpened = header.setupState.asleep;
    fire("focusout", new Element("-1"));
    fire("focusin", new Element(null));
    expect([cardOpened, header.setupState.asleep, header.setupState.move]).toEqual([true, false, "stretch"]);
  });

  it("wakes on the next input with a stretch", () => {
    const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT });
    vi.advanceTimersByTime(30000);
    fire("keydown", null);
    expect([setup.asleep, setup.move, setup.eyes]).toEqual([false, "stretch", "open"]);
  });

  it("wakes when called (the exposed wake)", () => {
    const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT });
    vi.advanceTimersByTime(30000);
    setup.wake();
    expect([setup.asleep, setup.move]).toEqual([false, "stretch"]);
  });

  it("never sleeps while he answers", async () => {
    const props = reactive({ bot: BOT, state: "thinking" });
    const { state } = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
    vi.advanceTimersByTime(60000);
    const answering = state().asleep;
    props.state = "idle";
    await nextTick();
    vi.advanceTimersByTime(30000);
    expect([answering, state().asleep]).toEqual([false, true]);
  });

  it("stays awake for 30 seconds after he has written something new", async () => {
    const props = reactive({ bot: BOT, lastBotMessageAt: null });
    const { state } = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
    vi.advanceTimersByTime(25000);
    props.lastBotMessageAt = new Date(Date.now()).toISOString();
    await nextTick();
    vi.advanceTimersByTime(5000);
    const justWritten = state().asleep;
    vi.advanceTimersByTime(25000);
    expect([justWritten, state().asleep]).toEqual([false, true]);
  });

  it("wakes as he writes something new", async () => {
    const props = reactive({ bot: BOT, lastBotMessageAt: null });
    const { state } = bareMountChild(MercbotAmazingHeader, () => ({ ...props }));
    vi.advanceTimersByTime(30000);
    props.lastBotMessageAt = Date.now();
    await nextTick();
    expect(state().asleep).toBe(false);
  });
});

describe("amazing mode's Mercbot growing big again", () => {
  const scroller = (fromBottom) => ({ scrollHeight: 2000, clientHeight: 500, scrollTop: 1500 - fromBottom, closest: () => true });

  it("grows only once the chat is at its end", () => {
    page.scroller = scroller(200);
    const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT });
    setup.used();
    vi.advanceTimersByTime(10000);
    const scrolledUp = setup.big;
    page.scroller = scroller(3);
    setup.used();
    vi.advanceTimersByTime(10000);
    expect([scrolledUp, setup.big]).toEqual([false, true]);
  });

  it("stays small while something is typed in the composer", () => {
    page.scroller = scroller(0);
    page.composer = { value: "half a thought" };
    const { setup } = bareMount(MercbotAmazingHeader, { bot: BOT });
    setup.used();
    vi.advanceTimersByTime(10000);
    const typed = setup.big;
    page.composer.value = "";
    setup.used();
    vi.advanceTimersByTime(10000);
    expect([typed, setup.big]).toEqual([false, true]);
  });
});

describe("the header's face", () => {
  it("is Mercbot's orange cloud, or in a den the bot as it is", () => {
    const den = { id: "2", name: "Chef", color: "#3949AB", shape: "storm" };
    const mercbot = bareMount(MercbotAmazingHeader, { bot: den }).setup.face;
    const own = bareMount(MercbotAmazingHeader, { bot: den, den: true }).setup.face;
    expect([mercbot.shape, own.shape, own.color]).toEqual(["mercbot", "storm", "#3949AB"]);
  });
});

describe("the header unmounted", () => {
  it("leaves no timer of its own behind: his moods, glances, sleep, rest and tap hint all stop", () => {
    document.hidden = false;
    const { setup, unmount } = bareMount(MercbotAmazingHeader, { bot: BOT });
    setup.used();
    fire("pointermove", null);
    const running = vi.getTimerCount();
    unmount();
    const left = vi.getTimerCount();
    vi.advanceTimersByTime(120000);
    expect([running > 0, left, setup.asleep, setup.lid, setup.inUse]).toEqual([true, 0, false, "open", true]);
  });
});
