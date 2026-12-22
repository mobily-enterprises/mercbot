import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSSRApp, h, nextTick, provide, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { CALLS_KEY, CALLS_SHOWN, RING_EVERY_MS, RING_MS, callerOf, ringsNow } from "../../src/components/mercbot/roomCalls.js";
import { useRoomCalls } from "../../src/components/mercbot/useRoomCalls.js";
import { useWaitingMarks } from "../../src/components/mercbot/useWaitingMarks.js";

// A call from another room (amazing mode, plan item 17, P18, plan-review gap 4): something for the person in a place
// they aren't looking at slides in and rings, calmly: one call per room, its line updated in place, a room ringing at
// most once in three minutes; news already there on load, resume or reconnect shows without ringing; a quiet pill
// while the person types, talks or drives the computer; Go there puts a stage away first and opens the room; × folds
// the call into the room's mark.
const { default: MercbotRoomCall } = await import("../../src/components/mercbot/MercbotRoomCall.vue");
const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");

const ME = "7";
const room = (id, title, extra = {}) => ({ id, title, kind: "public", place: {}, people: [{ userId: "8", name: "Anna Bell" }], bots: [], ...extra });
const mention = (id, text = "can you check the dates?") => ({ id, authorUserId: "8", preview: text, body: { mentionedPeople: [{ id: ME }] } });
const mentioned = (chat, message) => ({ ...chat, unread: true, mentioned: true, latest: message, preview: message.preview });

describe("when a call rings", () => {
  const memory = () => ({ rungAt: {}, heardAt: {} });
  it("rings for news heard live, never for news there on load, resume or reconnect", () => {
    expect(ringsNow({ chatId: "2", ring: true, state: "new", arrived: "live", at: 1 }, memory(), 1000)).toBe(true);
    expect(ringsNow({ chatId: "2", ring: false, state: "new", arrived: "load", at: 1 }, memory(), 1000)).toBe(false);
  });

  it("rings a room again for newer news only three minutes after it last rang", () => {
    const seen = { rungAt: { 2: 1000 }, heardAt: { 2: 1000 } };
    const newer = (at) => ({ chatId: "2", ring: false, state: "called", arrived: "live", at });
    expect(ringsNow(newer(2000), seen, 1000 + RING_EVERY_MS - 1)).toBe(false);
    expect(ringsNow(newer(2000), seen, 1000 + RING_EVERY_MS)).toBe(true);
    expect(ringsNow(newer(1000), seen, 1000 + RING_EVERY_MS)).toBe(false);
  });
});

describe("who calls", () => {
  it("is whoever wrote the room's latest message: a person by their initials, a bot by its face", () => {
    const chat = room("2", "Rome trip", { latest: mention("20") });
    expect(callerOf(chat, ME)).toEqual({ name: "Anna Bell", initials: "AB", bot: null });
    const asked = room("3", "Accounts", { bots: [{ botId: "5", name: "Penny", color: "#123456", shape: "blob" }], latest: { id: "30", authorBotId: "5" } });
    expect(callerOf(asked, ME)).toMatchObject({ name: "Penny", bot: { id: "5", name: "Penny" } });
  });
});

/**
 * The shell's calls over a real waiting model: `chats` the list, `open` the chat shown; the stage, the live view and what
 * opening a chat does are the test's.
 */
function callsOver({ chats, open = "1", stageOpen = false } = {}) {
  const state = reactive({ chats, open, stageOpen, live: null });
  const done = [];
  let calls = null;
  let waiting = null;
  const mounted = bareMount({
    setup() {
      waiting = useWaitingMarks({ chats: () => state.chats, me: () => ME, openId: () => state.open, messagesByChat: () => ({}), markRead: () => {} });
      calls = useRoomCalls({
        on: () => true,
        waiting,
        chats: () => state.chats,
        me: () => ME,
        currentChatId: () => state.open,
        messagesByChat: () => ({}),
        addressedChatId: () => "",
        selectChat: (chatId) => { done.push(["select", chatId]); state.open = chatId; },
        stage: { open: () => state.stageOpen, putAway: () => { done.push(["stage away"]); state.stageOpen = false; } },
        live: () => state.live
      });
      return () => h("div");
    }
  });
  return { state, done, calls: () => calls, waiting: () => waiting, unmount: mounted.unmount };
}

describe("the shell's calls", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows what was there on load without ringing, then rings for news heard live, once a room, its line updated in place", async () => {
    const over = callsOver({ chats: [room("1", "Mine"), mentioned(room("2", "Rome trip"), mention("20"))] });
    await nextTick();
    expect(over.calls().shown.value.calls.map((call) => [call.chatId, call.ringing])).toEqual([["2", false]]);
    over.state.chats = [...over.state.chats, mentioned(room("3", "Launch party"), mention("30", "cake?"))];
    await nextTick();
    expect(over.calls().shown.value.calls.map((call) => [call.chatId, call.ringing])).toEqual([["3", true], ["2", false]]);
    vi.advanceTimersByTime(RING_MS);
    expect(over.calls().shown.value.calls.map((call) => call.ringing)).toEqual([false, false]);
    // More in the same room: one call still, its line new, no second ring within three minutes.
    over.state.chats = over.state.chats.map((chat) => (chat.id === "3" ? mentioned(chat, mention("31", "and candles?")) : chat));
    await nextTick();
    const calls = over.calls().shown.value.calls;
    expect(calls.map((call) => call.chatId)).toEqual(["3", "2"]);
    expect(calls[0].line).toBe("Anna Bell, in Launch party: and candles?");
    expect(calls[0].ringing).toBe(false);
    over.unmount();
  });

  it("comes back from a resume (a page back in sight, a stream reconnected) without ringing", async () => {
    const over = callsOver({ chats: [room("1", "Mine")] });
    await nextTick();
    over.waiting().resume();
    over.state.chats = [...over.state.chats, mentioned(room("2", "Rome trip"), mention("20"))];
    await nextTick();
    expect(over.calls().shown.value.calls.map((call) => [call.chatId, call.ringing])).toEqual([["2", false]]);
    over.unmount();
  });

  it("never rings on a resume for a room that rang before, whatever came there meanwhile", async () => {
    const over = callsOver({ chats: [room("1", "Mine")] });
    await nextTick();
    over.state.chats = [...over.state.chats, mentioned(room("2", "Rome trip"), mention("20"))];
    await nextTick();
    vi.advanceTimersByTime(RING_EVERY_MS);
    over.waiting().resume();
    over.state.chats = over.state.chats.map((chat) => (chat.id === "2" ? mentioned(chat, mention("21", "and the hotel?")) : chat));
    await nextTick();
    expect(over.calls().shown.value.calls.map((call) => [call.chatId, call.ringing, call.line])).toEqual([["2", false, "Anna Bell, in Rome trip: and the hotel?"]]);
    over.unmount();
  });

  it("shows at most three, newest first, the rest as +n", async () => {
    const over = callsOver({ chats: [room("1", "Mine")] });
    await nextTick();
    for (const id of ["2", "3", "4", "5", "6"]) {
      vi.advanceTimersByTime(10);
      over.state.chats = [...over.state.chats, mentioned(room(id, `Room ${id}`), mention(`${id}0`))];
      await nextTick();
    }
    expect(CALLS_SHOWN).toBe(3);
    expect(over.calls().shown.value.calls.map((call) => call.chatId)).toEqual(["6", "5", "4"]);
    expect(over.calls().shown.value.more).toBe(2);
    over.unmount();
  });

  it("is a quiet pill, never ringing, while the composer has focus, a voice conversation is on or the person drives the computer", async () => {
    const page = { querySelector: () => null, addEventListener: () => {}, removeEventListener: () => {}, hidden: false };
    vi.stubGlobal("document", page);
    const over = callsOver({ chats: [room("1", "Mine")] });
    await nextTick();
    over.calls().typing(true);
    over.state.chats = [...over.state.chats, mentioned(room("2", "Rome trip"), mention("20"))];
    await nextTick();
    expect([over.calls().quiet.value, over.calls().shown.value.calls[0].ringing]).toEqual([true, false]);
    over.calls().typing(false);
    expect(over.calls().quiet.value).toBe(false);
    over.state.live = { chatId: "1", inControl: true };
    expect(over.calls().quiet.value).toBe(true);
    over.state.live = null;
    page.querySelector = (selector) => (selector === ".mb-call" ? {} : null);
    over.calls().typing(false);
    expect(over.calls().quiet.value).toBe(true);
    over.unmount();
  });

  it("Go there puts the stage away first, then opens the room; the call goes as the room is seen", async () => {
    const over = callsOver({ chats: [room("1", "Mine"), mentioned(room("2", "Rome trip"), mention("20"))], stageOpen: true });
    await nextTick();
    over.calls().goThere("2");
    await nextTick();
    expect(over.done).toEqual([["stage away"], ["select", "2"]]);
    expect(over.calls().shown.value.calls).toEqual([]);
    over.unmount();
  });

  it("× folds the call into its room's mark", async () => {
    const over = callsOver({ chats: [room("1", "Mine"), mentioned(room("2", "Rome trip"), mention("20"))] });
    await nextTick();
    over.calls().dismiss("2");
    expect(over.calls().shown.value.calls).toEqual([]);
    expect(over.waiting().marks.value[2].state).toBe("dismissed");
    over.unmount();
  });
});

describe("a call drawn", () => {
  const call = { chatId: "2", title: "Rome trip", line: "Anna, in Rome trip: can you check the dates?", scene: "studio", bot: null, caller: { name: "Anna Bell", initials: "AB", bot: null }, ringing: true };
  function render(props) {
    const app = createSSRApp({ render: () => h(MercbotRoomCall, props) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    return renderToString(app);
  }

  it("shows the room, who calls and their line, with Go there and ×, ringing", async () => {
    const html = await render({ calls: [call], more: 0, quiet: false });
    expect(html).toContain("mb-room-call--ringing");
    expect(html).toContain("can you check the dates?");
    expect(html).toContain("Go there");
    expect(html).toContain("aria-label=\"Not now: Rome trip\"");
    expect(html).toContain(">AB<");
  });

  it("is a small pill while the person is busy, no ring, still a way there", async () => {
    const html = await render({ calls: [call], more: 2, quiet: true });
    expect(html).toContain("mb-room-call--pill");
    expect(html).not.toContain("mb-room-call--ringing");
    expect(html).not.toContain(">Go there<");
    expect(html).toContain("aria-label=\"Go to Rome trip: Anna, in Rome trip: can you check the dates?\"");
    expect(html).toContain("+2");
  });
});

describe("a call and Mercbot", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("wakes him as it rings", async () => {
    const calls = { on: true, shown: { value: { calls: [], more: 0 } }, quiet: { value: false }, rang: reactive({ value: 0 }), goThere: () => {}, dismiss: () => {} };
    // Provided under its symbol, as the shell provides it.
    let state = null;
    const page = bareMount({
      setup() {
        provide(CALLS_KEY, calls);
        return () => h(MercbotAmazingHeader, { bot: { id: "1", name: "Mercbot" }, ref: (found) => { if (found) state = found.$.setupState; } });
      }
    });
    vi.advanceTimersByTime(30000);
    expect(state.asleep).toBe(true);
    calls.rang.value += 1;
    await nextTick();
    expect([state.asleep, state.move]).toEqual([false, "stretch"]);
    page.unmount();
  });
});
