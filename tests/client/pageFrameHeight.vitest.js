import { markRaw } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// A page's frame (MercbotPageFrame.vue) as tall as its page says it is; a tick the page saved that the server refused
// passed on as a failure; and a card's preview, which reads the page's address only once the card is in sight and
// answers no message. The page routes are stand-ins counting the address reads; the frame hears its messages on a
// stand-in window, and the card's sight is a stand-in IntersectionObserver the test moves (browser.js
// watchElementVisible, the real one).
const routes = vi.hoisted(() => ({ frames: 0, tick: async () => ({}) }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    frame: async () => {
      routes.frames += 1;
      return { src: "https://pages.example/p/41?sig=x" };
    },
    tick: (...args) => routes.tick(...args)
  }
}));
const { default: MercbotPageFrame } = await import("../../src/components/mercbot/MercbotPageFrame.vue");

const PROPS = { botId: "7", chatId: "9", path: "/files/chat/Pages/plan.html" };
const OWN = { name: "the page's own window" };
const height = (value) => ({ source: OWN, origin: "null", data: { mercbotPage: 1, kind: "height", height: value } });

let listeners = [];
const sight = { report: null };
beforeEach(() => {
  listeners = [];
  routes.frames = 0;
  routes.tick = async () => ({});
  sight.report = null;
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    removeEventListener: () => {}
  });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback) {
      sight.report = (visible) => callback([{ isIntersecting: visible }]);
    }

    observe() {}

    disconnect() {
      sight.report = null;
    }
  });
});

/** The frame mounted on `props`, its element a stand-in whose window is the page's, and a way to hear a message. */
async function framed(props) {
  const mounted = bareMount(MercbotPageFrame, props);
  await nextTurn();
  mounted.setup.frame = markRaw({ tag: "iframe", contentWindow: OWN });
  return { mounted, hear: (event) => listeners.forEach((listener) => listener(event)) };
}

describe("a page's frame", () => {
  it("is as tall as its page says, rounded up", async () => {
    const { html } = await rendered(MercbotPageFrame, PROPS, (frame) => {
      frame.src = "https://pages.example/p/41?sig=x";
      frame.frame = markRaw({ tag: "iframe", contentWindow: OWN });
      frame.onMessage(height(812.4));
    });
    expect(/<iframe[^>]* style="([^"]*)"/u.exec(html)?.[1]).toBe("height:813px;");
  });

  it("passes on a tick the server refused as one failure", async () => {
    const refused = Object.assign(new Error("This page was changed meanwhile."), { status: 409 });
    routes.tick = async () => { throw refused; };
    const failures = [];
    const { mounted, hear } = await framed({ ...PROPS, onFailure: (error) => failures.push(error) });
    hear({ source: OWN, origin: "null", data: { mercbotPage: 1, kind: "ticks", items: [{ tick: 0, done: true }] } });
    await nextTurn();
    expect(failures).toEqual([refused]);
    mounted.unmount();
  });
});

describe("a card's preview of a page", () => {
  it("reads the page's address only once the card is in sight, and only once", async () => {
    const { mounted } = await framed({ ...PROPS, preview: true });
    const reads = [routes.frames];
    sight.report(false);
    await nextTurn();
    reads.push(routes.frames);
    // Still watched here; a frame that read while out of sight stopped watching, and has no report to make.
    sight.report?.(true);
    await nextTurn();
    reads.push(routes.frames, sight.report);
    expect(reads).toEqual([0, 0, 1, null]);
    expect(mounted.setup.src).toBe("https://pages.example/p/41?sig=x");
    mounted.unmount();
  });

  it("answers no message from its page", async () => {
    const { mounted, hear } = await framed({ ...PROPS, preview: true });
    sight.report(true);
    await nextTurn();
    mounted.setup.frame = markRaw({ tag: "iframe", contentWindow: OWN });
    hear(height(812));
    expect(mounted.setup.height).toBe(0);
    mounted.unmount();
  });
});
