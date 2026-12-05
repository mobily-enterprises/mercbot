import { h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { streamsOpened } from "./fakeEvents.js";

// The home's news stream as the shell holds it (useChatEvents.js, through eventStream.js and JSKIT's openEventStream,
// D-251): a stream that drops opens again by itself a second later, as a new connection with Mercbot's handlers and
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
function shellNews() {
  const store = {
    knowsChat: () => true,
    chatsNow: () => [],
    mergeChats: vi.fn(),
    messagesByChat: ref({}),
    catchUp: vi.fn(async () => null)
  };
  const work = { chatFromServer: vi.fn() };
  return bareMount({
    setup() {
      useChatEvents({
        store,
        work,
        team: { load: vi.fn(async () => {}) },
        onDropped: () => {},
        onComputer: () => {},
        onRooms: () => {},
        onRoom: () => {},
        archived: { archivedCount: ref(0), changed: async () => {}, counted: () => {} }
      });
      return () => h("div");
    }
  });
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
  vi.unstubAllGlobals();
});

describe("the home's news stream", () => {
  it("opens again a second after it drops, its handlers on the new connection only, and catches up there", async () => {
    const page = shellNews();
    await streamsOpened();
    const [first] = Stream.opened;
    first.send("open");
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
});
