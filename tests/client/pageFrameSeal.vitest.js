import { createSSRApp, h, markRaw, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A bot's HTML page is sealed (D-40, D-74): framed from its page-only address in a sandbox that lets it run scripts and
// nothing else (no origin of its own, no forms, no popups, no top navigation), credentialless, without a referrer, and
// with no camera, microphone, place, screen or clipboard. A page a stranger's words steered talks to Mercbot only by
// messages from its own frame, sent from no origin ("null"), and a link or an app it asks for opens only while the
// person has just acted in it. The page route is a stand-in answering the frame's address; ticks are noted.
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

/** The frame mounted with a stand-in window: the messages it hears, what it opens, and where the focus is. */
async function framed() {
  const listeners = [];
  const opened = [];
  const page = { activeElement: null };
  vi.stubGlobal("window", {
    addEventListener: (type, listener) => type === "message" && listeners.push(listener),
    removeEventListener: () => {},
    open: (...args) => opened.push(args)
  });
  vi.stubGlobal("document", page);
  vi.stubGlobal("navigator", { userActivation: { isActive: true } });
  said.ticks = [];
  const mounted = bareMount(MercbotPageFrame, PROPS);
  await vi.waitFor(() => expect(mounted.setup.src).toBe("https://pages.example/p/41?sig=x"));
  // The tests' components render for the server, so the frame element is a stand-in: its window is the page's.
  const own = { name: "the page's own window" };
  mounted.setup.frame = markRaw({ tag: "iframe", contentWindow: own });
  const hear = (source, origin, data) => listeners.forEach((listener) => listener({ source, origin, data }));
  return { mounted, opened, own, hear, focusPage: () => { page.activeElement = mounted.setup.frame; } };
}

afterEach(() => vi.unstubAllGlobals());

describe("a sealed page's frame", () => {
  it("runs scripts and nothing else: no origin, forms, popups or top navigation, no cookies, referrer or devices", async () => {
    const app = createSSRApp({ render: () => h(MercbotPageFrame, PROPS) });
    app.mixin({
      serverPrefetch() {
        if (this.$.type === MercbotPageFrame) this.$.setupState.src = "https://pages.example/p/41?sig=x";
      }
    });
    const iframe = /<iframe[^>]*>/u.exec(await renderToString(app))?.[0];
    expect(/ sandbox="([^"]*)"/u.exec(iframe)?.[1]).toBe("allow-scripts");
    expect(iframe).toContain(" credentialless");
    expect(/ referrerpolicy="([^"]*)"/u.exec(iframe)?.[1]).toBe("no-referrer");
    expect(/ allow="([^"]*)"/u.exec(iframe)?.[1].replaceAll("&#39;", "'")).toBe(
      "camera 'none'; microphone 'none'; geolocation 'none'; display-capture 'none'; clipboard-read 'none'; clipboard-write 'none'"
    );
  });

  it("hears only its own frame's messages, sent from no origin", async () => {
    const { mounted, opened, own, hear, focusPage } = await framed();
    focusPage();
    const ticks = { mercbotPage: 1, kind: "ticks", items: [{ tick: 0, done: true }] };
    hear({ name: "another window" }, "null", link);
    hear({ name: "another window" }, "null", ticks);
    hear(own, "https://evil.example", link);
    hear(own, "https://evil.example", ticks);
    hear(own, window.location?.origin ?? "https://mercbot.example", ticks);
    expect([opened, said.ticks]).toEqual([[], []]);
    hear(own, "null", link);
    hear(own, "null", ticks);
    await nextTick();
    expect([opened, said.ticks]).toEqual([[["https://museum.example/visit", "_blank", "noopener,noreferrer"]], [[{ tick: 0, done: true }]]]);
    mounted.unmount();
  });

  it("opens a link it asks for only while the person has just acted in it", async () => {
    const { mounted, opened, own, hear, focusPage } = await framed();
    hear(own, "null", link);
    expect(opened).toEqual([]);
    focusPage();
    vi.stubGlobal("navigator", { userActivation: { isActive: false } });
    hear(own, "null", link);
    expect(opened).toEqual([]);
    vi.stubGlobal("navigator", { userActivation: { isActive: true } });
    hear(own, "null", link);
    expect(opened).toEqual([["https://museum.example/visit", "_blank", "noopener,noreferrer"]]);
    mounted.unmount();
  });
});
