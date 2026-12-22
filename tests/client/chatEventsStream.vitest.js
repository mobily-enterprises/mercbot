import { h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { streamsOpened } from "./fakeEvents.js";

// The home's news stream as the shell holds it (useChatEvents.js, through eventStream.js and JSKIT's openEventStream,
// D-251): its first connection catches up on what came while it opened, since the page's list, chat and team were read
// before it; a stream that drops opens again by itself a second later, as a new connection with Mercbot's handlers and
// none left on the dropped one, and that connection catches up on what was missed (D-19); once the shell is gone the
// stream is closed and never opens again. The browser's EventSource is a stand-in that keeps every listener, as the
// browser does; the clock is the test's own.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { list: vi.fn(async () => ({ chats: [], startedAt: "1", archivedCount: 0 })) } }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef(null), load: async () => {} }) };
});
const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
const { useChatEvents } = await import("../../src/components/mercbot/useChatEvents.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { workRefusals } = await import("../../src/components/mercbot/accountApi.js");

class Stream {
  static opened = [];

  constructor(url) {
    this.url = url;
    this.listeners = new Map();
    this.closed = false;
    Stream.opened.push(this);
  }

  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(listener);
  }

  removeEventListener(type, listener) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
  }

  /** The server's event of `type`, heard by every listener. */
  send(type, data = {}) {
    for (const listener of [...(this.listeners.get(type) || [])]) listener({ data: JSON.stringify(data) });
  }

  /** How many listeners it still holds. */
  held() {
    return [...this.listeners.values()].reduce((count, listeners) => count + listeners.size, 0);
  }
}

/** The shell's part that follows the news, mounted with stand-ins for what it changes. */
function shellNews({ knows = () => true, loaded = {}, onConnected = () => {} } = {}) {
  const store = {
    knowsChat: knows,
    chatsNow: () => [],
    mergeChats: vi.fn(),
    messagesByChat: ref(loaded),
    catchUp: vi.fn(async () => null)
  };
  const work = { chatFromServer: vi.fn() };
  const team = { load: vi.fn(async () => {}) };
  const onRooms = vi.fn();
  const page = bareMount({
    setup() {
      useChatEvents({
        store,
        work,
        team,
        onDropped: () => {},
        onComputer: () => {},
        onRooms,
        onRoom: () => {},
        archived: { archivedCount: ref(0), changed: async () => {}, counted: () => {} },
        onConnected
      });
      return () => h("div");
    }
  });
  return Object.assign(page, { store, team, onRooms });
}

beforeEach(() => {
  vi.useFakeTimers();
  Stream.opened = [];
  vi.stubGlobal("EventSource", Stream);
  setCurrentHome("rossi");
  chatsApi.list.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the home's news stream", () => {
  // 2026-12-08: news written between the page's reads and its stream's first connection (a ticket and a connection
  // later, slow on a loaded server) was never heard, so another chat's news didn't move it up the list.
  it("catches up on its first connection: the list, each loaded chat from its cursor, the team and the public rooms", async () => {
    const page = shellNews({ loaded: { 7: [] } });
    await streamsOpened();
    expect(chatsApi.list).not.toHaveBeenCalled();
    Stream.opened[0].send("open");
    await Promise.resolve();
    expect([chatsApi.list.mock.calls, page.store.catchUp.mock.calls.map(([chatId]) => chatId), page.team.load.mock.calls.length]).toEqual([[[{ hidden: true }]], ["7"], 1]);
    await vi.waitFor(() => expect(page.onRooms).toHaveBeenCalledTimes(1));
    page.unmount();
  });

  it("opens again a second after it drops, its handlers on the new connection only, and catches up there", async () => {
    const page = shellNews();
    await streamsOpened();
    const [first] = Stream.opened;
    first.send("open");
    chatsApi.list.mockClear();
    first.send("error");
    expect(first.closed).toBe(true);
    expect(first.held()).toBe(0);
    await vi.advanceTimersByTimeAsync(999);
    expect(Stream.opened).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await streamsOpened();
    expect(Stream.opened.map((stream) => stream.url)).toEqual(["/api/w/rossi/bot-events", "/api/w/rossi/bot-events"]);
    expect(chatsApi.list).not.toHaveBeenCalled();
    Stream.opened[1].send("open");
    expect(chatsApi.list.mock.calls).toEqual([[{ hidden: true }]]);
    page.unmount();
  });

  // Item 17: news caught up on a connection, a reconnection's after a drop above all, calls without ringing; whoever
  // keeps the calls hears of each connection before its catch-up reads anything.
  it("tells of each connection, a reconnection too, before it catches up", async () => {
    const heard = [];
    const page = shellNews({ onConnected: () => heard.push(chatsApi.list.mock.calls.length) });
    await streamsOpened();
    Stream.opened[0].send("open");
    Stream.opened[0].send("error");
    await vi.advanceTimersByTimeAsync(1000);
    await streamsOpened();
    Stream.opened[1].send("open");
    expect([heard, chatsApi.list.mock.calls.length]).toEqual([[0, 1], 2]);
    page.unmount();
  });

  it("closes as the shell goes, releasing its handlers, and never opens again", async () => {
    const page = shellNews();
    await streamsOpened();
    const [first] = Stream.opened;
    page.unmount();
    expect([first.closed, first.held()]).toEqual([true, 0]);
    first.send("error");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(Stream.opened).toHaveLength(1);
  });

  // D-281: work for this person refused inside a bot's turn in one of their chats counts as refused work on their page,
  // as a refused request does, so a page part that shows why reads again; news of a chat this page doesn't know, such
  // as another home's, doesn't.
  it("counts a refusal in one of the page's chats as refused work, and none in a chat it doesn't know", async () => {
    const page = shellNews({ knows: (chatId) => chatId === "5" });
    await streamsOpened();
    const before = workRefusals.value;
    Stream.opened[0].send("refused", { chatId: "5" });
    Stream.opened[0].send("refused", { chatId: "9" });
    expect(workRefusals.value).toBe(before + 1);
    page.unmount();
  });
});
