import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A chat's computer's screen over VNC (MercbotVncScreen.vue, D-13, D-197) waits as it connects, each wait at its real
// length on the test's clock: a connect that failed out of sight tries again after 2 s, three tries in all, then says
// it couldn't reach the screen; a ticket not answered in 8 s and a handshake not done in 15 s count as failed; a screen
// that showed and dropped opens again after 1.5 s; it counts as showing once its first frame isn't blank, looked at
// every 150 ms, or after 5 s; and no wait is left behind once the screen shows. The ticket route, noVNC (whose
// disconnect tells its listeners, as noVNC's does) and the socket are stand-ins; the screen's own connect is called as
// its mounting calls it, on a stand-in for the element it draws in, whose canvas the test paints.
const vnc = vi.hoisted(() => ({ tickets: [], screens: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  STREAM_TRIES: 6,
  computerApi: { ticket: () => new Promise((resolve, reject) => { vnc.tickets.push({ resolve, reject }); }) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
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
const { default: MercbotVncScreen } = await import("../../src/components/mercbot/MercbotVncScreen.vue");

const SERVER_ERROR = Object.assign(new Error("Internal server error."), { status: 500 });
// The screen's canvas: blank (black) until the test paints it.
const canvas = { painted: false, width: 800, height: 600, getContext: () => ({ getImageData: () => ({ data: canvas.painted ? [200, 200, 200, 255] : [0, 0, 0, 255] }) }) };

beforeEach(() => {
  vnc.tickets = [];
  vnc.screens = [];
  canvas.painted = false;
  vi.useFakeTimers();
  vi.stubGlobal("window", { location: { protocol: "http:", host: "mercbot.test", href: "http://mercbot.test/" } });
  vi.stubGlobal("WebSocket", class { constructor(url) { this.url = url; } });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The screen's words once `act(setup)` has run on its state, awake, connecting as it mounts. */
async function screen(act) {
  const { text } = await rendered(MercbotVncScreen, { chatId: "9", awake: true }, async (setup) => {
    setup.target = { querySelector: (selectors) => (selectors === "canvas" ? canvas : null) };
    setup.connect();
    await act(setup);
  });
  return text;
}
/** Moves the clock by `ms`, with every answer it lets through. */
const after = (ms) => vi.advanceTimersByTimeAsync(ms);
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

  it("says it couldn't reach the screen after its third try fails, and tries no more", async () => {
    const shown = [];
    const text = await screen(async (setup) => {
      for (const at of [0, 1, 2]) {
        vnc.tickets[at].reject(SERVER_ERROR);
        await after(0);
        shown.push(setup.failed);
        await after(2000);
      }
    });
    expect([shown, vnc.tickets.length, text]).toEqual([[false, false, true], 3, "Couldn't reach the screen. Try again"]);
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
    await screen(async (setup) => {
      await answerTicket();
      canvas.painted = true;
      vnc.screens[0].tell("connect");
      await after(0);
      seen.push(setup.connected);
      vnc.screens[0].tell("disconnect");
      seen.push(setup.connected);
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
    await screen(async (setup) => {
      await answerTicket();
      vnc.screens[0].tell("connect");
      await after(100);
      canvas.painted = true;
      await after(49);
      seen.push(setup.connected);
      await after(1);
      seen.push(setup.connected);
    });
    expect(seen).toEqual([false, true]);
  });

  it("counts as showing after 5 s of a blank picture, at the next look", async () => {
    const seen = [];
    await screen(async (setup) => {
      await answerTicket();
      vnc.screens[0].tell("connect");
      await after(5099);
      seen.push(setup.connected);
      await after(1);
      seen.push(setup.connected);
    });
    expect(seen).toEqual([false, true]);
  });

  it("leaves no wait behind once it shows", async () => {
    let left = null;
    await screen(async (setup) => {
      await answerTicket();
      canvas.painted = true;
      vnc.screens[0].tell("connect");
      await after(0);
      left = [setup.connected, vi.getTimerCount()];
    });
    expect(left).toEqual([true, 0]);
  });
});
