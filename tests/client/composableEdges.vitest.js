import { computed, defineComponent, effectScope, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { streamsOpened } from "./fakeEvents.js";

// Edges of four of the shell's helpers: Escape while a word is still being composed (an IME), a computer's live stream
// that the server ended for good, a bot's Knowledge still being read when its card goes, and the archived chats' read
// that fails while nobody is waiting on it. Their routes are stand-ins.
const api = vi.hoisted(() => ({}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: new Proxy({}, { get: (_, name) => (...args) => api[name](...args) })
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { archived: (...args) => api.archived(...args) }
}));

const { useEscapeToClose } = await import("../../src/components/mercbot/useEscapeToClose.js");
const { useComputerStream } = await import("../../src/components/mercbot/computerApi.js");
const { useBotKnowledge } = await import("../../src/components/mercbot/useBotKnowledge.js");
const { useArchivedChats } = await import("../../src/components/mercbot/useArchivedChats.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");

const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
/** A promise the test settles. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
  setCurrentHome("rossi");
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Escape on a full-screen viewer", () => {
  function viewer() {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    let closed = 0;
    const mounted = bareMount(defineComponent({ setup() { useEscapeToClose(() => { closed += 1; }); return () => null; } }));
    const press = (extra) => page.dispatchEvent(Object.assign(new Event("keydown", { cancelable: true }), { key: "Escape", ...extra }));
    return { press, closed: () => closed, unmount: mounted.unmount };
  }

  it("leaves a word being composed to the keyboard's own composer, and closes on the next Escape", () => {
    const { press, closed, unmount } = viewer();
    press({ isComposing: true });
    press({ keyCode: 229 });
    expect(closed()).toBe(0);
    press({});
    expect(closed()).toBe(1);
    unmount();
  });
});

describe("a computer's live stream the server ended", () => {
  /** The streams opened, each with its listeners, as the browser's EventSource would hold them. */
  function streams() {
    const opened = [];
    vi.stubGlobal("EventSource", class {
      constructor(url) {
        this.url = url;
        this.listeners = {};
        opened.push(this);
      }
      addEventListener(name, listener) { this.listeners[name] = listener; }
      removeEventListener(name, listener) { if (this.listeners[name] === listener) delete this.listeners[name]; }
      close() { this.closed = true; }
    });
    return opened;
  }
  const STREAM = "/api/w/rossi/chats/12/computer/stream";

  // The stream is JSKIT's (openEventStream): one that drops, or that the browser gives up on (a proxy's 502 while a
  // server starts), is opened again by itself a second later, then longer each time, with a fresh ticket.
  it("is opened again by itself a second after it drops, and not before", async () => {
    vi.useFakeTimers();
    const opened = streams();
    const scope = effectScope();
    scope.run(() => useComputerStream(ref("12"), ref(true)));
    await streamsOpened();
    opened[0].listeners.error(new Event("error"));
    await vi.advanceTimersByTimeAsync(999);
    expect(opened.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await streamsOpened();
    expect([opened.map((source) => source.url), opened[0].closed]).toEqual([[STREAM, STREAM], true]);
    scope.stop();
  });

  it("is never opened again once the screen is closed", async () => {
    vi.useFakeTimers();
    const opened = streams();
    const active = ref(true);
    const scope = effectScope();
    scope.run(() => useComputerStream(ref("12"), active));
    await streamsOpened();
    opened[0].listeners.error(new Event("error"));
    active.value = false;
    await nextTick();
    await vi.advanceTimersByTimeAsync(60000);
    await streamsOpened();
    expect(opened.length, "closed meanwhile").toBe(1);
    scope.stop();
  });
});

describe("a bot's Knowledge", () => {
  const READING = { pieces: [{ id: "1", state: "reading", mode: null, chars: 0, partsDone: 0, partsTotal: 0 }], totals: { chars: 0 } };
  const card = () => bareMount(defineComponent({
    setup() {
      return useBotKnowledge({ bot: () => ({ id: "7" }), tab: computed(() => "details"), onFailure: () => {} });
    },
    render: () => null
  }));

  it("isn't read again once its card has gone, though a file was still being read", async () => {
    vi.useFakeTimers();
    let reads = 0;
    const first = deferred();
    api.knowledge = () => {
      reads += 1;
      return reads === 1 ? first.promise : Promise.resolve(READING);
    };
    const shown = card();
    shown.unmount();
    first.resolve(READING);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reads).toBe(1);
  });

  it("says a piece that couldn't be opened or saved in Mercbot's words when the request failed on the way", async () => {
    api.knowledge = async () => ({ pieces: [], totals: { chars: 0 } });
    api.knowledgePiece = async () => { throw OFFLINE; };
    api.addKnowledge = async () => { throw OFFLINE; };
    const shown = card();
    await shown.setup.openPiece({ id: "3", kind: "text", title: "Prices" });
    expect(shown.setup.editor.problem).toBe("That couldn't be opened. Couldn't reach Mercbot. Check your connection and try again.");
    shown.setup.openNew();
    shown.setup.editor.title = "Hours";
    await shown.setup.saveEditor();
    expect(shown.setup.editor.problem).toBe("That didn't save. Couldn't reach Mercbot. Check your connection and try again.");
    shown.unmount();
  });

  it("says the server's own words when it refused a piece", async () => {
    api.knowledge = async () => ({ pieces: [], totals: { chars: 0 } });
    api.addKnowledge = async () => { throw Object.assign(new Error("That's longer than 200,000 characters."), { status: 422 }); };
    const shown = card();
    shown.setup.openNew();
    await shown.setup.saveEditor();
    expect(shown.setup.editor.problem).toBe("That's longer than 200,000 characters.");
    shown.unmount();
  });
});

describe("the archived chats' read", () => {
  const store = { takeChats: () => {} };

  it("tells the page once when it fails, even when nobody waits on it, and reads again on the next open", async () => {
    const failures = [];
    const reads = [];
    const taken = [];
    api.archived = async () => { reads.push("failed"); throw OFFLINE; };
    const archived = useArchivedChats({ store: { takeChats: (chats) => taken.push(chats) }, count: 3, onFailure: (error) => failures.push(error) });
    await expect(archived.load()).resolves.toBeUndefined();
    expect(failures).toEqual([OFFLINE]);
    const OLD_FLAT = { id: "9", title: "Old flat" };
    api.archived = async () => { reads.push("read"); return { chats: [OLD_FLAT], next: null, archivedCount: 4 }; };
    await archived.load();
    await archived.load();
    expect([failures.length, reads, taken, archived.archivedCount.value]).toEqual([1, ["failed", "read"], [[OLD_FLAT]], 4]);
  });

  it("tells the page when reading them again after a change fails", async () => {
    const failures = [];
    api.archived = async () => { throw OFFLINE; };
    const archived = useArchivedChats({ store, count: 3, onFailure: (error) => failures.push(error) });
    await archived.changed();
    expect(failures).toEqual([OFFLINE]);
  });
});
