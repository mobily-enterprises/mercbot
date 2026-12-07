import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// The small live picture of a chat's computer beside the chats (D-185, amended 2026-12-07; the owner: a live "peek"
// while chatting): moved corner to corner by its bar's arrow keys or dragged, the corner remembered in the tab; open
// through the chat's turns until closed, and shown again when its chat is, after a reload too; cheap while small (a lower
// quality asked of its screen server) and no screen at all while the tab is hidden; and opened small from the bot's
// working indicator. Session storage is a stand-in Map; the computer's routes are stand-ins.
const api = vi.hoisted(() => ({ handBack: async () => ({ messages: [] }) }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const vue = await vi.importActual("vue");
  return { computerApi: api, useComputerStream: () => ({ state: vue.ref("awake") }) };
});
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
const { cornerAfterKey, cornerAt, rememberedCorner, rememberedOpen, useSmallScreen } = await import("../../src/components/mercbot/livePeek.js");
const { useLiveView } = await import("../../src/components/mercbot/useLiveView.js");
const { default: MercbotWorkingScreen } = await import("../../src/components/mercbot/MercbotWorkingScreen.vue");

/** The tab's session storage, standing in. */
function sessionIn(kept) {
  return { getItem: (key) => (kept.has(key) ? kept.get(key) : null), setItem: (key, value) => kept.set(key, String(value)) };
}
const liveView = () => useLiveView({
  store: { appendMessages: () => {}, updateChat: () => {} },
  work: { setWork: () => {}, requestReply: async () => {} },
  chatBotFace: () => ({ name: "Chef" }),
  chatLeader: () => ({ id: "7", name: "Chef" }),
  reportFailure: (text, error) => { throw error || new Error(text); }
});
let kept = new Map();
beforeEach(() => {
  kept = new Map();
  vi.stubGlobal("sessionStorage", sessionIn(kept));
});
afterEach(() => vi.unstubAllGlobals());

describe("the small picture's corner", () => {
  it("moves by its bar's arrow keys: Left and Right change its side, Up and Down its edge", () => {
    expect(["ArrowLeft", "ArrowDown", "ArrowUp", "ArrowRight", "Enter"].map((key) => cornerAfterKey("top-right", key)))
      .toEqual(["top-left", "bottom-right", "top-right", "top-right", null]);
    expect(cornerAfterKey("bottom-left", "ArrowUp")).toBe("top-left");
  });

  it("goes, dragged, to the corner nearest where it's let go", () => {
    expect([cornerAt(100, 100, 1000, 800), cornerAt(900, 700, 1000, 800), cornerAt(900, 100, 1000, 800), cornerAt(100, 700, 1000, 800)])
      .toEqual(["top-left", "bottom-right", "top-right", "bottom-left"]);
  });

  it("is remembered in the tab, top right until it's moved", () => {
    expect(rememberedCorner()).toBe("top-right");
    const live = liveView();
    live.movePeek("bottom-left");
    expect([live.peekCorner.value, rememberedCorner(), liveView().peekCorner.value]).toEqual(["bottom-left", "bottom-left", "bottom-left"]);
  });
});

describe("the small picture, open", () => {
  it("is remembered for its chat while it's open, and forgotten once closed or brought back full size", async () => {
    const live = liveView();
    live.openComputer({ chatId: "9", small: true });
    const whileOpen = rememberedOpen("9");
    await live.closeLive();
    const closed = rememberedOpen("9");
    live.openComputer({ chatId: "9", small: true });
    live.restore();
    expect([whileOpen, closed, rememberedOpen("9")]).toEqual([true, false, false]);
  });

  it("shows again, small and watching, when its chat is shown (after a reload too)", () => {
    liveView().openComputer({ chatId: "9", small: true });
    const reloaded = liveView();
    reloaded.chatShown("12");
    const otherChat = reloaded.liveView.value;
    reloaded.chatShown("9");
    expect([otherChat, reloaded.liveView.value?.chatId, reloaded.liveView.value?.minimised, reloaded.liveView.value?.inControl])
      .toEqual([null, "9", true, false]);
  });

  it("doesn't replace a computer open full size", () => {
    liveView().openComputer({ chatId: "9", small: true });
    const live = liveView();
    live.openComputer({ chatId: "12" });
    live.chatShown("9");
    expect([live.liveView.value.chatId, live.liveView.value.minimised]).toEqual(["12", false]);
  });
});

describe("the small picture's screen", () => {
  /** The screen as a VNC screen keeps it, `small` and `hidden` the test's own. */
  function screenFor(small, hidden) {
    const rfb = { qualityLevel: 6, compressionLevel: 2 };
    const told = [];
    const scope = effectScope();
    const thrift = scope.run(() => useSmallScreen({ small, hidden, screen: () => rfb, close: () => told.push("close"), open: () => told.push("open") }));
    return { rfb, told, scope, thrift };
  }

  it("asks a lower quality of its screen server while small, and its own full size", async () => {
    const small = ref(false);
    const { rfb, scope } = screenFor(small, ref(false));
    small.value = true;
    await nextTick();
    const whileSmall = { ...rfb };
    small.value = false;
    await nextTick();
    scope.stop();
    expect([whileSmall, rfb]).toEqual([{ qualityLevel: 2, compressionLevel: 9 }, { qualityLevel: 6, compressionLevel: 2 }]);
  });

  it("closes its screen while the tab is hidden, so no picture is asked for, and opens it again once the tab shows", async () => {
    const hidden = ref(false);
    const { told, scope } = screenFor(ref(true), hidden);
    hidden.value = true;
    await nextTick();
    const away = [...told];
    hidden.value = false;
    await nextTick();
    scope.stop();
    expect([away, told]).toEqual([["close"], ["close", "open"]]);
  });

  it("full size, keeps its screen while the tab is hidden", async () => {
    const hidden = ref(false);
    const { told, scope } = screenFor(ref(false), hidden);
    hidden.value = true;
    await nextTick();
    scope.stop();
    expect(told).toEqual([]);
  });
});

describe("the bot's working indicator", () => {
  it("offers Watch small beside its full-size open", async () => {
    const { text } = await rendered(MercbotWorkingScreen, { chatId: "9" });
    expect(text).toBe("This chat's computer Watch small");
  });
});
