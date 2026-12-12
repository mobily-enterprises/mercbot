import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A chat's computer's screen over VNC: a ticket is asked for the computer shown, then noVNC opens the screen with it. A
// change of chat or of
// whether its computer is awake (the screen's watch: disconnect, then connect again if awake), or leaving (disconnect),
// while a ticket is on its way never opens the screen that ticket was for: the screen asked for since opens, or nothing
// does. The ticket route, noVNC and the socket are stand-ins; the screen's own connect and disconnect are called as its
// watch and its leaving call them, on a stand-in for the element it draws in.
const vnc = vi.hoisted(() => ({ tickets: [], refusals: [], opened: [], keys: [] }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  STREAM_TRIES: 6,
  computerApi: { ticket: () => new Promise((resolve, reject) => { vnc.tickets.push(resolve); vnc.refusals.push(reject); }) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@novnc/novnc", () => ({
  default: class {
    constructor(target, channel) {
      vnc.opened.push(new URL(channel.url).searchParams.get("ticket"));
    }
    addEventListener() {}
    disconnect() {}
    sendKey(keysym) {
      vnc.keys.push(keysym);
    }
    focus() {}
  }
}));
const { default: MercbotVncScreen } = await import("../../src/components/mercbot/MercbotVncScreen.vue");

/** Renders the screen, awake, once `act(setup)` has run on its own state and functions. */
async function screen(act) {
  await rendered(MercbotVncScreen, { chatId: "9", awake: true }, async (setup) => {
    setup.target = { querySelector: () => null };
    await act(setup);
  });
}
// Answers the tickets asked for so far, in order: "first", "second", ..., then waits for the connects asking for them to
// finish (each opened its screen, or, superseded, stopped).
const answerTickets = async (connects) => {
  vnc.tickets.forEach((resolve, at) => resolve({ ticket: ["first", "second", "third"][at] }));
  await Promise.all(connects);
};

beforeEach(() => {
  vnc.tickets = [];
  vnc.refusals = [];
  vnc.opened = [];
  vnc.keys = [];
  vi.stubGlobal("window", { location: { protocol: "http:", host: "mercbot.test", href: "http://mercbot.test/" } });
  vi.stubGlobal("WebSocket", class { constructor(url) { this.url = url; } });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("a computer's screen while its ticket is on its way", () => {
  it("opens the screen asked for since, with its own ticket, when the bot changes", async () => {
    await screen(async (setup) => {
      const first = setup.connect();
      setup.disconnect();
      const second = setup.connect();
      await answerTickets([first, second]);
    });
    expect(vnc.tickets.length, "the new bot's ticket is asked for").toBe(2);
    expect(vnc.opened).toEqual(["second"]);
  });

  it("opens nothing once the computer is asleep or the screen is gone", async () => {
    await screen(async (setup) => {
      const first = setup.connect();
      setup.disconnect();
      await answerTickets([first]);
    });
    expect(vnc.opened).toEqual([]);
  });
});

// A screen that was showing and is opened again (control changed hands, the computer slept or another chat's is shown)
// isn't showing meanwhile: it says it's connecting or starting again, and tells the live view, which offers Take over
// only while the screen shows.
describe("a computer's screen opened again while it showed", () => {
  it("says it's no longer showing, once, until the new screen comes", async () => {
    const told = [];
    const { text } = await rendered(MercbotVncScreen, { chatId: "9", awake: false, heard: true, onDisconnected: () => told.push("disconnected") }, (setup) => {
      setup.connected = true;
      setup.disconnect();
      setup.disconnect();
    });
    expect([text, told]).toEqual(["Waking the computer…", ["disconnected"]]);
  });
});

// A computer that didn't start (the person, 28 Nov: "Starting the desktop…" stayed up through a failure) says why, with
// Retry, which asks the live view for another start, and Report a problem (D-280); one still starting says so.
describe("a computer's screen while it starts", () => {
  const shown = async (props) => (await rendered(MercbotVncScreen, { chatId: "9", ...props })).text;

  it("says why it didn't start, with Retry and Report a problem", async () => {
    expect(await shown({ awake: false, problem: "The bot's browser didn't start." })).toBe(
      "The computer didn't start. The bot's browser didn't start. Retry Report a problem"
    );
  });

  it("says it's waking while it starts and its server hasn't said its phase yet", async () => {
    expect(await shown({ awake: false, heard: true })).toBe("Waking the computer…");
  });

  it("says it's connecting to the computer, never that it's starting, until anything has said its state", async () => {
    expect(await shown({ awake: false, heard: false })).toBe("Connecting to this chat's computer…");
  });
});

// Quality pass: a screen the server refused to open (its ticket refused) says the server's words at once, with Try
// again; only a screen nothing answered for is "Couldn't reach the screen.", after its tries.
describe("a computer's screen the server refused", () => {
  it("says the server's refusal at once, with Try again, and asks for no more tickets", async () => {
    let text = "";
    const html = (await rendered(MercbotVncScreen, { chatId: "9", awake: true }, async (setup) => {
      setup.target = { querySelector: () => null };
      const connect = setup.connect();
      vnc.refusals[0](Object.assign(new Error("Only people in this chat can see its computer."), { status: 403, code: "chat_not_yours" }));
      await connect;
    })).html;
    text = html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
    expect([text, vnc.tickets.length]).toEqual(["Only people in this chat can see its computer. Try again", 1]);
  });

  it("says it couldn't reach the screen when it failed out of sight, never the server's hidden words", async () => {
    // Its three tries, 2 s apart on the test's clock (vncScreenWaits.vitest.js times them).
    vi.useFakeTimers();
    const html = (await rendered(MercbotVncScreen, { chatId: "9", awake: true }, async (setup) => {
      setup.target = { querySelector: () => null };
      setup.connect();
      for (const at of [0, 1, 2]) {
        vnc.refusals[at](Object.assign(new Error("Internal server error."), { status: 500 }));
        await vi.advanceTimersByTimeAsync(2000);
      }
    })).html;
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()).toBe("Couldn't reach the screen. Try again");
  });
});

// A paste (D-282) is typed on the screen that shows the computer, and on no screen before it shows.
describe("a paste typed on a computer's screen", () => {
  it("types each key once the screen shows, and nothing before", async () => {
    const answers = [];
    await screen(async (setup) => {
      const connect = setup.connect();
      await answerTickets([connect]);
      answers.push(setup.type("ab"));
      setup.connected = true;
      answers.push(setup.type("ab"));
    });
    expect([answers, vnc.keys]).toEqual([[false, true], [0x61, 0x62]]);
  });
});
