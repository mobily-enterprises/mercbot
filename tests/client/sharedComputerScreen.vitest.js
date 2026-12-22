import { effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// One live picture per chat (plan item 11): the small screen in a room or beside Mercbot and the big view on the stage
// show the same connection, so growing and shrinking never reconnects or goes black (sharedScreen.js). Each view is a
// stand-in for the frame it gives; the computer's stream, its ticket route, noVNC (whose disconnect tells its listeners,
// as noVNC's does) and the socket are stand-ins that note what was opened. Each test shows its own chat's computer, as
// the screens are the page's own.
const vnc = vi.hoisted(() => ({ tickets: [], screens: [], streams: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { onScopeDispose, ref: live } = await import("vue");
  return {
    computerKey: (chatId) => (chatId == null || chatId === "" ? "" : String(chatId)),
    computerApi: { ticket: (chatId) => new Promise((resolve, reject) => { vnc.tickets.push({ chatId, resolve, reject }); }) },
    useComputerStream(chatIdRef) {
      const stream = { chatId: chatIdRef.value, state: live("awake"), closed: false };
      onScopeDispose(() => { stream.closed = true; });
      vnc.streams.push(stream);
      return { state: stream.state, url: live(""), error: live(""), start: live(null), heard: live(true), link: live({ status: "open", attempt: 1 }), learned() {}, reconnect() {} };
    }
  };
});
vi.mock("@novnc/novnc", () => ({
  default: class {
    listeners = new Map();
    disconnects = 0;
    constructor(target, channel) {
      this.target = target;
      this.ticket = new URL(channel.url).searchParams.get("ticket");
      vnc.screens.push(this);
    }
    addEventListener(type, listener) {
      this.listeners.set(type, listener);
    }
    tell(type) {
      return this.listeners.get(type)?.();
    }
    disconnect() {
      this.disconnects += 1;
      this.tell("disconnect");
    }
    focus() {}
    sendKey(keysym) {
      vnc.keys.push(keysym);
    }
  }
}));
const { LINGER_MS, useSharedScreen } = await import("../../src/components/mercbot/sharedScreen.js");

// The screen's canvas: blank (black) until the test paints it.
const canvas = { painted: false, width: 800, height: 600, getContext: () => ({ getImageData: () => ({ data: canvas.painted ? [200, 200, 200, 255] : [0, 0, 0, 255] }) }) };
/** A stand-in element: what it's in, and the canvas inside it. */
const element = (name) => ({
  name,
  parentNode: null,
  className: "",
  appendChild(child) { child.parentNode = this; },
  remove() { this.parentNode = null; },
  querySelector: (selectors) => (selectors === "canvas" ? canvas : null)
});
const page = { hidden: false, listeners: new Set() };

let chat = 0;
beforeEach(() => {
  chat += 1;
  vnc.tickets = [];
  vnc.screens = [];
  vnc.streams = [];
  vnc.keys = [];
  canvas.painted = false;
  page.hidden = false;
  page.listeners.clear();
  vi.useFakeTimers();
  vi.stubGlobal("window", { location: { protocol: "http:", host: "mercbot.test", href: "http://mercbot.test/" } });
  vi.stubGlobal("WebSocket", class { constructor(url) { this.url = url; } });
  vi.stubGlobal("document", {
    get hidden() { return page.hidden; },
    createElement: () => element("screen"),
    addEventListener: (type, listener) => page.listeners.add(listener),
    removeEventListener: (type, listener) => page.listeners.delete(listener)
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A view of this test's chat's computer: `frame` given when it shows the picture, its size and control the test's. */
function view({ shows = true, small = ref(false), control = ref(false), inline = false, chatId = String(chat) } = {}) {
  const scope = effectScope();
  const frame = shows ? ref(element("frame")) : null;
  const shown = scope.run(() => useSharedScreen(chatId, { frame, small, control, inline }));
  return { scope, frame, shown, small, control, close: () => scope.stop() };
}
/** Moves the clock by `ms`, with every answer it lets through. */
const after = (ms) => vi.advanceTimersByTimeAsync(ms);
/** Answers the newest ticket, lets noVNC open with it and its first picture come. */
async function showPicture() {
  await after(0);
  vnc.tickets.at(-1).resolve({ ticket: `t${vnc.tickets.length}` });
  await after(0);
  canvas.painted = true;
  vnc.screens.at(-1).tell("connect");
  await after(0);
}
/** Where the screen's element is now: the name of the view whose frame holds it. */
const holderOf = (views) => Object.entries(views).find(([, each]) => vnc.screens[0].target.parentNode === each.frame?.value)?.[0] ?? "";

describe("one live picture per chat", () => {
  it("is one stream and one screen however many views show it", async () => {
    view({ small: ref(true) });
    await showPicture();
    const big = view();
    await after(0);
    expect([vnc.streams.length, vnc.tickets.length, vnc.screens.length, big.shown.connected.value]).toEqual([1, 1, 1, true]);
  });

  it("moves into the big view and back into the small one with no new ticket, its quality switched on the same screen", async () => {
    const small = view({ small: ref(true) });
    await showPicture();
    const seen = [[holderOf({ small }), vnc.screens[0].qualityLevel]];
    const big = view();
    await nextTick();
    seen.push([holderOf({ small, big }), vnc.screens[0].qualityLevel, small.shown.here.value, big.shown.here.value]);
    big.close();
    await nextTick();
    seen.push([holderOf({ small, big }), vnc.screens[0].qualityLevel, small.shown.connected.value]);
    expect([seen, vnc.tickets.length, vnc.screens[0].disconnects]).toEqual([
      [["small", 2], ["big", 6, false, true], ["small", 2, true]], 1, 0
    ]);
  });

  it("keeps the big view's picture when a small view is drawn after it", async () => {
    const big = view();
    await showPicture();
    const small = view({ small: ref(true) });
    await nextTick();
    expect([holderOf({ small, big }), small.shown.shownIn.value]).toEqual(["big", "full"]);
  });

  // The small screen (a room's slot, or the live view made small with Watch small) is where the person looks: a working
  // screen or Your turn card in the chat's line, drawn as a bot works, never leaves it dark.
  it("stays in a small view when a view in the chat's line is drawn beside it, which says where it is", async () => {
    const small = view({ small: ref(true) });
    await showPicture();
    const line = view({ inline: true });
    await nextTick();
    expect([holderOf({ small, line }), small.shown.here.value, line.shown.shownIn.value]).toEqual(["small", true, "small"]);
  });

  it("closes once the last view is gone, a moment later, and keeps it for a view drawn in its place", async () => {
    const first = view();
    await showPicture();
    first.close();
    const again = view();
    await after(LINGER_MS);
    const kept = [vnc.screens[0].disconnects, vnc.streams[0].closed, again.shown.connected.value];
    again.close();
    await after(LINGER_MS);
    expect([kept, vnc.screens[0].disconnects, vnc.streams[0].closed, vnc.tickets.length]).toEqual([[0, false, true], 1, true, 1]);
  });

  it("follows the computer's state for a view that shows no picture, and opens no screen for it alone", async () => {
    const watcher = view({ shows: false });
    await after(0);
    expect([watcher.shown.state.value, vnc.streams.length, vnc.tickets.length]).toEqual(["awake", 1, 0]);
  });
});

describe("taking over the shared picture", () => {
  it("opens it again once, with a new ticket, when the big view takes control, and not as it's minimised and restored", async () => {
    const small = ref(false);
    const control = ref(false);
    const big = view({ small, control });
    await showPicture();
    control.value = true;
    await nextTick();
    await showPicture();
    const tookOver = [vnc.tickets.length, vnc.screens[1].viewOnly];
    small.value = true;
    await nextTick();
    const minimised = [vnc.tickets.length, vnc.screens[1].viewOnly];
    small.value = false;
    await nextTick();
    expect([tookOver, minimised, vnc.tickets.length, vnc.screens[1].viewOnly, big.shown.connected.value]).toEqual([[2, false], [2, true], 2, false, true]);
  });

  it("asks for a driver's ticket when control is taken while the watcher's ticket is on its way, and never opens the watcher's", async () => {
    const control = ref(false);
    view({ control });
    await after(0);
    control.value = true;
    await nextTick();
    await showPicture();
    vnc.tickets[0].resolve({ ticket: "watcher" });
    await after(0);
    expect([vnc.tickets.length, vnc.screens.map((screen) => [screen.ticket, screen.viewOnly])]).toEqual([2, [["t2", false]]]);
  });

  it("opens a driver's screen again at once when the server ends it as control passes", async () => {
    const control = ref(true);
    view({ control });
    await showPicture();
    control.value = false;
    await nextTick();
    vnc.screens[0].tell("disconnect");
    await after(0);
    expect(vnc.tickets.length).toBe(2);
  });
});

describe("the shared picture on a hidden tab", () => {
  const hide = (hidden) => {
    page.hidden = hidden;
    for (const listener of page.listeners) listener();
  };

  it("asks for no picture while only a small view shows it, and opens again as the tab shows", async () => {
    view({ small: ref(true) });
    await showPicture();
    hide(true);
    await nextTick();
    const away = [vnc.screens[0].disconnects, vnc.tickets.length];
    hide(false);
    await after(0);
    expect([away, vnc.tickets.length]).toEqual([[1, 1], 2]);
  });

  it("keeps it while a full view shows it", async () => {
    view();
    await showPicture();
    hide(true);
    await nextTick();
    expect(vnc.screens[0].disconnects).toBe(0);
  });
});

// Moved from the single screen (vncScreen.vitest.js): a ticket on its way when the computer sleeps never opens its
// screen, a refusal says the server's words, and a paste is typed only once the picture shows.
describe("the shared picture while its ticket is on its way", () => {
  it("opens the other chat's screen with its own ticket when the view's chat changes, and never the first", async () => {
    const chatId = ref(`${chat}a`);
    view({ chatId });
    await after(0);
    chatId.value = `${chat}b`;
    await after(0);
    vnc.tickets.forEach((ticket, at) => ticket.resolve({ ticket: ["first", "second"][at] }));
    await after(0);
    expect([vnc.tickets.map((ticket) => ticket.chatId), vnc.screens.map((screen) => screen.ticket)]).toEqual([[`${chat}a`, `${chat}b`], ["second"]]);
  });

  it("opens nothing once the computer is asleep", async () => {
    view();
    await after(0);
    vnc.streams[0].state.value = "asleep";
    await nextTick();
    vnc.tickets[0].resolve({ ticket: "first" });
    await after(0);
    expect(vnc.screens).toEqual([]);
  });

  it("says the server's refusal at once, and asks for no more tickets", async () => {
    const { shown } = view();
    await after(0);
    vnc.tickets[0].reject(Object.assign(new Error("Only people in this chat can see its computer."), { status: 403 }));
    await after(5000);
    expect([shown.failed.value, shown.refusal.value, vnc.tickets.length]).toEqual([true, "Only people in this chat can see its computer.", 1]);
  });

  it("types a paste once the picture shows, and nothing before", async () => {
    const { shown } = view();
    await after(0);
    const before = shown.type("ab");
    await showPicture();
    expect([before, shown.type("ab"), vnc.keys]).toEqual([false, true, [0x61, 0x62]]);
  });
});
