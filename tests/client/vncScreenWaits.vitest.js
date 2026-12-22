import { effectScope, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A chat's computer's one live picture (sharedScreen.js, D-13, D-197, plan item 11) waits as it connects, each wait at
// its real length on the test's clock: a connect that failed out of sight tries again after 2 s, three tries in all,
// then says it couldn't reach the screen; a ticket not answered in 8 s and a handshake not done in 15 s count as
// failed; a screen that showed and dropped opens again after 1.5 s; it counts as showing once its first frame isn't
// blank, looked at every 150 ms, or after 5 s; and no wait is left behind once the screen shows. The computer's stream
// (awake), the ticket route, noVNC (whose disconnect tells its listeners, as noVNC's does) and the socket are
// stand-ins; one view shows the picture, in a stand-in frame, on a stand-in page whose canvas the test paints.
const vnc = vi.hoisted(() => ({ tickets: [], screens: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref: live } = await import("vue");
  return {
    computerKey: (chatId) => String(chatId ?? ""),
    computerApi: { ticket: () => new Promise((resolve, reject) => { vnc.tickets.push({ resolve, reject }); }) },
    useComputerStream: () => ({ state: live("awake"), url: live(""), error: live(""), start: live(null), heard: live(true), link: live({ status: "open", attempt: 1 }), learned() {}, reconnect() {} })
  };
});
vi.mock("@novnc/novnc", () => ({
  default: class {
    listeners = new Map();
    disconnects = 0;
    constructor() {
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
  }
}));
const { LINGER_MS, useSharedScreen } = await import("../../src/components/mercbot/sharedScreen.js");

const SERVER_ERROR = Object.assign(new Error("Internal server error."), { status: 500 });
// The screen's canvas: blank (black) until the test paints it.
const canvas = { painted: false, width: 800, height: 600, getContext: () => ({ getImageData: () => ({ data: canvas.painted ? [200, 200, 200, 255] : [0, 0, 0, 255] }) }) };
const element = () => ({ parentNode: null, appendChild(child) { child.parentNode = this; }, remove() {}, querySelector: (selectors) => (selectors === "canvas" ? canvas : null) });

let chat = 0;
beforeEach(() => {
  chat += 1;
  vnc.tickets = [];
  vnc.screens = [];
  canvas.painted = false;
  vi.useFakeTimers();
  vi.stubGlobal("window", { location: { protocol: "http:", host: "mercbot.test", href: "http://mercbot.test/" } });
  vi.stubGlobal("WebSocket", class { constructor(url) { this.url = url; } });
  vi.stubGlobal("document", { hidden: false, createElement: element, addEventListener() {}, removeEventListener() {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Moves the clock by `ms`, with every answer it lets through. */
const after = (ms) => vi.advanceTimersByTimeAsync(ms);
/** Shows this test's chat's computer in one view, connecting as it's shown, while `act(shown)` runs; then it's gone. */
async function screen(act) {
  const scope = effectScope();
  const shown = scope.run(() => useSharedScreen(String(chat), { frame: ref(element()) }));
  await after(0);
  await act(shown);
  scope.stop();
  await after(LINGER_MS);
}
/** Answers the newest ticket asked for, and lets noVNC open with it. */
async function answerTicket() {
  vnc.tickets.at(-1).resolve({ ticket: `t${vnc.tickets.length}` });
  await after(0);
}

describe("a computer's screen that fails to connect out of sight", () => {
  it("tries again 2 s after a failure, not before", async () => {
    const asked = [];
    await screen(async () => {
      vnc.tickets[0].reject(SERVER_ERROR);
      await after(1999);
      asked.push(vnc.tickets.length);
      await after(1);
      asked.push(vnc.tickets.length);
    });
    expect(asked).toEqual([1, 2]);
  });

  it("fails after its third try fails, and tries no more", async () => {
    const failed = [];
    await screen(async (shown) => {
      for (const at of [0, 1, 2]) {
        vnc.tickets[at].reject(SERVER_ERROR);
        await after(0);
        failed.push(shown.failed.value);
        await after(2000);
      }
    });
    expect([failed, vnc.tickets.length]).toEqual([[false, false, true], 3]);
  });
});

describe("a computer's screen whose ticket isn't answered", () => {
  it("gives up on it after 8 s and asks for another 2 s later", async () => {
    const asked = [];
    await screen(async () => {
      await after(7999);
      asked.push(vnc.tickets.length);
      await after(1 + 1999);
      asked.push(vnc.tickets.length);
      await after(1);
      asked.push(vnc.tickets.length);
    });
    expect(asked).toEqual([1, 1, 2]);
  });
});

describe("a computer's screen whose handshake doesn't finish", () => {
  it("gives up on it after 15 s and asks for another ticket 1.5 s later", async () => {
    const seen = [];
    await screen(async () => {
      await answerTicket();
      await after(14999);
      seen.push([vnc.screens[0].disconnects, vnc.tickets.length]);
      await after(1);
      seen.push([vnc.screens[0].disconnects, vnc.tickets.length]);
      await after(1500);
      seen.push([vnc.screens[0].disconnects, vnc.tickets.length]);
    });
    expect(seen).toEqual([[0, 1], [1, 1], [1, 2]]);
  });
});

describe("a computer's screen that showed and dropped", () => {
  it("opens again 1.5 s later, not before", async () => {
    const seen = [];
    await screen(async (shown) => {
      await answerTicket();
      canvas.painted = true;
      vnc.screens[0].tell("connect");
      await after(0);
      seen.push(shown.connected.value);
      vnc.screens[0].tell("disconnect");
      seen.push(shown.connected.value);
      await after(1499);
      seen.push(vnc.tickets.length);
      await after(1);
      seen.push(vnc.tickets.length);
    });
    expect(seen).toEqual([true, false, 1, 2]);
  });
});

describe("a computer's screen as it first shows", () => {
  it("counts as showing at the first look that finds its picture drawn, every 150 ms", async () => {
    const seen = [];
    await screen(async (shown) => {
      await answerTicket();
      vnc.screens[0].tell("connect");
      await after(100);
      canvas.painted = true;
      await after(49);
      seen.push(shown.connected.value);
      await after(1);
      seen.push(shown.connected.value);
    });
    expect(seen).toEqual([false, true]);
  });

  it("counts as showing after 5 s of a blank picture, at the next look", async () => {
    const seen = [];
    await screen(async (shown) => {
      await answerTicket();
      vnc.screens[0].tell("connect");
      await after(5099);
      seen.push(shown.connected.value);
      await after(1);
      seen.push(shown.connected.value);
    });
    expect(seen).toEqual([false, true]);
  });

  it("leaves no wait behind once it shows", async () => {
    let left = null;
    await screen(async (shown) => {
      await answerTicket();
      canvas.painted = true;
      vnc.screens[0].tell("connect");
      await after(0);
      left = [shown.connected.value, vi.getTimerCount()];
    });
    expect(left).toEqual([true, 0]);
  });
});
