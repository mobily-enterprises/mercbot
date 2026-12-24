import { markRaw, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// A bot's HTML page is sealed (D-40, D-74): framed from its page-only address in a sandbox that lets it run scripts and
// nothing else (no origin of its own, no forms, no popups, no top navigation), credentialless, without a referrer, and
// with no camera, microphone, place, screen or clipboard. A page a stranger's words steered talks to Mercbot only by
// messages from its own frame, sent from no origin ("null"). A link or an app comes only over the private line its
// helper hands over before the page's own scripts run, and opens only just after the helper says the person pressed in
// the page, so the click in Mercbot that opened the page, still active as it loads, opens nothing. The page route is a
// stand-in answering the frame's address; ticks are noted.
const said = vi.hoisted(() => ({ ticks: [] }));
vi.mock("../../src/components/mercbot/filesApi.js", () => ({
  pagesApi: {
    frame: async () => ({ src: "https://pages.example/p/41?sig=x" }),
    tick: async (botId, path, items) => {
      said.ticks.push(items);
      return {};
    }
  }
}));
const { default: MercbotPageFrame } = await import("../../src/components/mercbot/MercbotPageFrame.vue");

const PROPS = { botId: "7", chatId: "9", path: "/files/chat/Pages/plan.html" };
const link = { mercbotPage: 1, kind: "link", href: "https://museum.example/visit" };
const app = { mercbotPage: 1, kind: "open-app", app: "quizzes", screen: "lesson", params: { lessonId: "12" } };
const pressed = { mercbotPage: 1, kind: "pressed" };
const lineMessage = { mercbotPage: 1, kind: "line" };

/** A stand-in for the helper's end of a MessageChannel: `say` is a message the helper sends over it. */
function helperLine() {
  const line = { onmessage: null, closed: false, close() { this.closed = true; } };
  return { line, say: (data) => line.onmessage?.({ data }) };
}

/** The frame mounted with a stand-in window: the messages it hears, what it opens, and where the focus is. */
async function framed() {
  const listeners = [];
  const opened = [];
  const apps = [];
  const page = { activeElement: null };
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    removeEventListener: () => {},
    open: (...args) => opened.push(args)
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { userActivation: { isActive: true } });
  said.ticks = [];
  const mounted = bareMount(MercbotPageFrame, { ...PROPS, onOpenApp: (door) => apps.push(door) });
  await vi.waitFor(() => expect(mounted.setup.src).toBe("https://pages.example/p/41?sig=x"));
  // The tests' components render for the server, so the frame element is a stand-in: its window is the page's.
  const own = { name: "the page's own window" };
  mounted.setup.frame = markRaw({ tag: "iframe", contentWindow: own });
  const hear = (source, origin, data, ports = []) => listeners.forEach((listener) => listener({ source, origin, data, ports }));
  /** The helper's line handed over by the page's own frame, as the helper does first thing. */
  const handLine = () => {
    const given = helperLine();
    hear(own, "null", lineMessage, [given.line]);
    return given;
  };
  return { mounted, opened, apps, own, hear, handLine, focusPage: () => { page.activeElement = mounted.setup.frame; } };
}

describe("a sealed page's frame", () => {
  it("runs scripts and nothing else: no origin, forms, popups or top navigation, no cookies, referrer or devices", async () => {
    const { html } = await rendered(MercbotPageFrame, PROPS, (frame) => {
      frame.src = "https://pages.example/p/41?sig=x";
    });
    const iframe = /<iframe[^>]*>/u.exec(html)?.[0];
    expect(/ sandbox="([^"]*)"/u.exec(iframe)?.[1]).toBe("allow-scripts");
    expect(iframe).toContain(" credentialless");
    expect(/ referrerpolicy="([^"]*)"/u.exec(iframe)?.[1]).toBe("no-referrer");
    expect(/ allow="([^"]*)"/u.exec(iframe)?.[1]).toBe(
      "camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'"
    );
  });

  it("hears only its own frame's messages, sent from no origin", async () => {
    const { mounted, own, hear } = await framed();
    const ticks = { mercbotPage: 1, kind: "ticks", items: [{ tick: 0, done: true }] };
    hear({ name: "another window" }, "null", ticks);
    hear(own, "https://evil.example", ticks);
    hear(own, window.location?.origin ?? "https://mercbot.example", ticks);
    expect(said.ticks).toEqual([]);
    hear(own, "null", ticks);
    await nextTick();
    expect(said.ticks).toEqual([[{ tick: 0, done: true }]]);
    mounted.unmount();
  });

  it("opens nothing a page asks for as it loads, while the click in Mercbot that opened it is still active", async () => {
    const { mounted, opened, apps, own, hear, handLine, focusPage } = await framed();
    // The page's own script takes the focus as it loads; the opening click's activation is still active.
    focusPage();
    const { say } = handLine();
    hear(own, "null", link);
    hear(own, "null", app);
    say(link);
    say(app);
    expect([opened, apps]).toEqual([[], []]);
    mounted.unmount();
  });

  it("opens a link or an app over the helper's line just after the person pressed in the page, and only then", async () => {
    const { mounted, opened, apps, handLine, focusPage } = await framed();
    const { say } = handLine();
    focusPage();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-12-23T10:00:00Z"));
      say(pressed);
      say(link);
      say(app);
      expect([opened, apps]).toEqual([[["https://museum.example/visit", "_blank", "noopener,noreferrer"]], [{ kind: "open-app", app: "quizzes", screen: "lesson", params: { lessonId: "12" } }]]);
      // Five seconds on, that press is spent.
      vi.setSystemTime(new Date("2026-12-23T10:00:05Z"));
      say(link);
      say(app);
      expect([opened.length, apps.length]).toEqual([1, 1]);
      // A press while the browser says the person's activation has ended, or with the focus outside the page, opens nothing.
      say(pressed);
      vi.stubGlobal("navigator", { userActivation: { isActive: false } });
      say(link);
      vi.stubGlobal("navigator", { userActivation: { isActive: true } });
      document.activeElement = null;
      say(link);
      expect(opened.length).toBe(1);
    } finally {
      vi.useRealTimers();
    }
    mounted.unmount();
  });

  it("takes the helper's line once for its frame, from its frame alone, and closes it when the page goes", async () => {
    const { mounted, opened, own, hear, handLine, focusPage } = await framed();
    focusPage();
    const elsewhere = helperLine();
    hear({ name: "another window" }, "null", lineMessage, [elsewhere.line]);
    hear(own, "https://evil.example", lineMessage, [elsewhere.line]);
    elsewhere.say(pressed);
    elsewhere.say(link);
    expect([elsewhere.line.onmessage, opened]).toEqual([null, []]);
    const helper = handLine();
    // A second line, from a document the page loaded in its frame after the helper's, is never listened to.
    const later = handLine();
    later.say(pressed);
    later.say(link);
    expect([later.line.onmessage, opened]).toEqual([null, []]);
    helper.say(pressed);
    helper.say(link);
    expect(opened).toEqual([["https://museum.example/visit", "_blank", "noopener,noreferrer"]]);
    mounted.unmount();
    expect(helper.line.closed).toBe(true);
  });
});
