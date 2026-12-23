import { h, nextTick, provide, reactive, ref, shallowRef } from "vue";
import { createVuetify } from "vuetify";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { CHAT_CARD_HOST_KEY } from "../../src/components/mercbot/chatCardHost.js";
import { announcedMove, closesOnTapOutside, createLayerStack, NO_LAYER_HISTORY, STAY_HERE_MS, SWIPE_DOWN_PX, swipeCloser, swipedDown } from "../../src/components/mercbot/layerStack.js";

// One way out of everything (amazing mode, plan-review gap 2): Back, Escape, a swipe down and a tap outside close the
// topmost layer in one fixed order (peek, Pocket/Find, card, card tray, stage/live view, flight); each layer adds one
// history entry, and one closed on the page leaves its entry spare for the next, Back still closing a layer while one is
// open. The browser's history is a stand-in that keeps its entries' positions.
const { default: MercbotDialogFrame } = await import("../../src/components/mercbot/MercbotDialogFrame.vue");

/** The browser's history as layers use it: its entries' positions, the page on the last. */
function standInHistory() {
  const entries = [0];
  return {
    entries,
    push: (at) => entries.push(at)
  };
}

/** Layers on a stand-in history; `closed` lists what each close closed. */
function layersWith(history = standInHistory()) {
  const closed = [];
  const stack = createLayerStack({ history });
  const open = (kind, entry) => stack.open({ kind, close: () => closed.push(kind), entry });
  return { stack, history, closed, open };
}

describe("the layers' one order", () => {
  it("closes the topmost first, whatever order they opened in: peek, Find, card, stage, flight", () => {
    const { stack, closed, open } = layersWith();
    for (const kind of ["stage", "flight", "card", "peek", "find"]) open(kind);
    while (stack.closeTop());
    expect(closed).toEqual(["peek", "find", "card", "stage", "flight"]);
  });

  it("closes the newest of two stacked cards first", () => {
    const { stack, closed } = layersWith();
    stack.open({ kind: "card", close: () => closed.push("first") });
    stack.open({ kind: "card", close: () => closed.push("second") });
    stack.closeTop();
    expect(closed).toEqual(["second"]);
  });

  it("answers that nothing closed where nothing is open", () => {
    expect(layersWith().stack.closeTop()).toBe(false);
  });

  it("opens none while amazing mode is off", () => {
    const stack = createLayerStack({ history: standInHistory(), on: () => false });
    stack.open({ kind: "card", close: () => {} });
    expect(stack.count()).toBe(0);
  });
});

describe("the layers' history entries", () => {
  it("adds one entry per layer, none for a flight", () => {
    const { history, open } = layersWith();
    open("card");
    open("peek");
    open("flight");
    expect(history.entries).toEqual([0, 1, 2]);
  });

  it("gives the entry of a layer closed on the page to the next layer, adding none", () => {
    const { history, open } = layersWith();
    open("card");
    const closePeek = open("peek");
    closePeek();
    open("peek");
    expect(history.entries).toEqual([0, 1, 2]);
  });

  it("gives the entry of the layer Escape closed to the next layer, adding none", () => {
    const { stack, history, open } = layersWith();
    open("card");
    open("peek");
    stack.closeTop();
    open("find");
    expect(history.entries).toEqual([0, 1, 2]);
  });

  it("closes the topmost layer on Back, leaving the one under it open", () => {
    const { stack, closed, open } = layersWith();
    open("card");
    open("peek");
    stack.popped(1);
    expect([closed, stack.kinds()]).toEqual([["peek"], ["card"]]);
  });

  it("closes the layer under on the next Back after Escape closed the topmost, never a Back doing nothing", () => {
    const { stack, closed, open } = layersWith();
    open("card");
    open("peek");
    stack.closeTop();
    stack.popped(1);
    expect([closed, stack.kinds()]).toEqual([["peek", "card"], []]);
  });

  it("keeps one entry as one peek replaces another", () => {
    const { history, open } = layersWith();
    const closeFirst = open("peek");
    closeFirst();
    open("peek");
    expect(history.entries).toEqual([0, 1]);
  });

  it("leaves the layers open after another chat opened with no entries of theirs to take back", () => {
    const { stack, history, open } = layersWith();
    const closeCard = open("card");
    history.entries.push(0);
    stack.forgetEntries();
    closeCard();
    expect(history.entries).toEqual([0, 1, 0]);
  });
});

describe("waiting for the layers to close", () => {
  it("runs at once with none open, else once the last open one closes, never while a peek is up", () => {
    const { stack, open } = layersWith();
    const ran = [];
    stack.whenEmpty(() => ran.push("at once"));
    const letPeekGo = open("peek");
    const letCardGo = open("card");
    stack.whenEmpty(() => ran.push("after"));
    letPeekGo();
    const whileCard = [...ran];
    letCardGo();
    letCardGo();
    expect([whileCard, ran]).toEqual([["at once"], ["at once", "after"]]);
  });
});

describe("a move Mercbot starts himself", () => {
  afterEach(() => vi.useRealTimers());

  it("is announced as going to the place, and plays after a moment and a half", async () => {
    vi.useFakeTimers();
    const go = vi.fn();
    const move = announcedMove("Workshop", go);
    await vi.advanceTimersByTimeAsync(STAY_HERE_MS - 1);
    const early = go.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1);
    expect([move.line, early, go.mock.calls.length]).toEqual(["Going to Workshop…", 0, 1]);
  });

  it("never plays once the person chose Stay here", async () => {
    vi.useFakeTimers();
    const go = vi.fn();
    const move = announcedMove("Workshop", go);
    const stayed = move.cancel();
    await vi.advanceTimersByTimeAsync(STAY_HERE_MS);
    expect([stayed, go.mock.calls.length, move.waiting]).toEqual([true, 0, false]);
  });
});

/** The shared frame as a card in a chat, with the shell's layers and the chat open in `where.chat`. */
function card(props, where = reactive({ chat: "7" })) {
  const stack = createLayerStack({ history: NO_LAYER_HISTORY });
  const closes = [];
  const chatId = ref(where.chat);
  let frame = null;
  const mounted = bareMount({
    setup() {
      provide(CHAT_CARD_HOST_KEY, { element: shallowRef("#cards"), chatId, layers: stack });
      return () => h(MercbotDialogFrame, { title: "Invite", ...props, onClose: () => closes.push("close"), ref: (found) => { if (found) frame = found.$; } });
    }
  }, {}, [createVuetify()]);
  return { stack, closes, chatId, frame: () => frame.setupState, unmount: mounted.unmount };
}

describe("a card in the chat as a layer", () => {
  it("is a card layer while it's open, and Escape asks its view to close it", () => {
    const { stack, closes } = card({ open: true });
    const kinds = stack.kinds();
    stack.closeTop();
    expect([kinds, closes]).toEqual([["card"], ["close"]]);
  });

  it("is no layer when it has no close, a card that stays until it's done", () => {
    expect(card({ open: true, closable: false }).stack.count()).toBe(0);
  });

  // A card held open while its work is under way (New home making the home): Escape or Back leave it open, and it stays
  // the topmost layer, so the next Escape never closes what's under it while it's still up.
  it("stays the topmost layer while it's held open and Escape is pressed", async () => {
    const { stack, closes } = card({ open: true, persistent: true });
    stack.closeTop();
    await nextTick();
    expect([closes, stack.kinds()]).toEqual([[], ["card"]]);
  });

  it("leaves the layers as it unmounts", () => {
    const { stack, unmount } = card({ open: true });
    unmount();
    expect(stack.count()).toBe(0);
  });

  it("stays with its chat, out of the layers, while half filled and the person is elsewhere, and is back on return", async () => {
    const { stack, chatId, frame } = card({ open: true });
    frame().edited = true;
    chatId.value = "9";
    await nextTick();
    const away = [stack.count(), frame().here];
    chatId.value = "7";
    await nextTick();
    expect([away, stack.count(), frame().here]).toEqual([[0, false], 1, true]);
  });

  it("comes along to the chat opened when nothing was typed in it", async () => {
    const { stack, chatId, frame } = card({ open: true });
    chatId.value = "9";
    await nextTick();
    expect([stack.count(), frame().here]).toEqual([1, true]);
  });
});

describe("a swipe down", () => {
  const touch = (clientX, clientY) => ({ changedTouches: [{ clientX, clientY }] });

  it("is a swipe down when the finger moves down far enough, more down than sideways", () => {
    expect([
      swipedDown({ x: 100, y: 100 }, { x: 110, y: 100 + SWIPE_DOWN_PX }),
      swipedDown({ x: 100, y: 100 }, { x: 100, y: 100 + SWIPE_DOWN_PX - 1 }),
      swipedDown({ x: 100, y: 100 }, { x: 200, y: 180 }),
      swipedDown({ x: 100, y: 200 }, { x: 100, y: 100 })
    ]).toEqual([true, false, false, false]);
  });

  it("closes the topmost layer from a surface's top edge", () => {
    const { stack, closed, open } = layersWith();
    open("stage");
    open("card");
    const swipe = swipeCloser(stack, { edge: true });
    swipe.start(touch(100, 10), { top: 0 });
    swipe.end(touch(100, 120));
    expect(closed).toEqual(["card"]);
  });

  it("closes nothing when it starts below a surface's top edge", () => {
    const { stack, closed, open } = layersWith();
    open("stage");
    const swipe = swipeCloser(stack, { edge: true });
    swipe.start(touch(100, 200), { top: 0 });
    swipe.end(touch(100, 400));
    expect(closed).toEqual([]);
  });

  it("closes a card on a swipe down its head", () => {
    const { stack, closes, frame } = card({ open: true });
    frame().headSwipeStart(touch(100, 10));
    frame().headSwipeEnd(touch(100, 120));
    expect([closes, stack.count()]).toEqual([["close"], 0]);
  });
});

describe("a tap outside", () => {
  it("closes a peek or the Pocket, and leaves a card, a tray or the stage open", () => {
    expect(["peek", "pocket", "find", "card", "tray", "stage", "live"].map(closesOnTapOutside)).toEqual([true, true, false, false, false, false, false]);
  });
});

// A page opened straight on a room (a link, a notification) has Mercbot's chat put behind it, without ever showing his
// chat while the room is up: a switch there, even for a moment, loses what the person types or touches (the browser
// walk, 22 Dec). The entry behind is the room's own, marked, and Back onto it shows Mercbot's chat then. The router is
// a stand-in that notes where it's sent.
describe("Mercbot's chat put behind a room opened by a link", () => {
  it("never sends the router to his chat while the room shows", async () => {
    const { seedDeepEntry } = await import("../../src/components/mercbot/layerStack.js");
    const shown = [];
    const go = (to) => {
      shown.push(to.query?.chat ?? "");
      return Promise.resolve();
    };
    const router = { currentRoute: { value: { path: "/w/acme", query: { chat: "9" }, hash: "" } }, replace: go, push: go };
    const seeded = seedDeepEntry(router, { back: null, current: "/w/acme?chat=9", position: 0 }, { query: { chat: "3" } });
    await promiseSteps();
    expect([seeded, shown.filter((chat) => chat !== "9")]).toEqual([true, []]);
  });
});
