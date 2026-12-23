import { describe, expect, it, vi } from "vitest";
import { embedMode, embeddedAddress, keptPath, leaveNotice, listenToApps, pathToGo, takeNotice, tellParent, withoutFramedBanner } from "../../src/components/apps/appEmbed.js";

// An app kept open (D-185, D-202): the same app page in a frame of the home's page, on its own screen above the bar or
// beside the chats, told where it runs by its address, talking to the home's page around it with small messages from its
// own origin only. There are no windows of their own (D-202).
const framed = { get self() { return 1; }, get top() { return 2; } };
const whole = { get self() { return 1; }, get top() { return 1; } };

describe("where an app page runs", () => {
  it("is a panel in a frame given in=panel", () => {
    expect(embedMode({ search: "?in=panel", view: framed })).toEqual({ mode: "panel", on: "" });
  });

  it("is a panel on its own screen above the bar", () => {
    expect(embedMode({ search: "?in=panel&on=layer", view: framed })).toEqual({ mode: "panel", on: "layer" });
  });

  it("is a panel on amazing mode's stage", () => {
    expect(embedMode({ search: "?in=panel&on=stage", view: framed })).toEqual({ mode: "panel", on: "stage" });
  });

  it("is a panel beside the chats when on= names no screen it knows", () => {
    expect(embedMode({ search: "?in=panel&on=elsewhere", view: framed })).toEqual({ mode: "panel", on: "" });
  });

  it("is a page when a panel's address is opened outside a frame", () => {
    expect(embedMode({ search: "?in=panel", view: whole })).toEqual({ mode: "", on: "" });
  });

  it("is a page when asked for a window, as there are no windows of their own (D-202)", () => {
    expect(embedMode({ search: "?in=window", view: whole })).toEqual({ mode: "", on: "" });
  });

  it("is a page in a frame whose address names no embedding", () => {
    expect(embedMode({ search: "", view: framed })).toEqual({ mode: "", on: "" });
  });

  it("keeps its screen's address without its embedding", () => {
    expect(keptPath("/apps/crm/deal/7", { in: "panel", on: "layer", tab: "notes" })).toBe("/apps/crm/deal/7?tab=notes");
    expect(keptPath("/apps/crm", { in: "panel" })).toBe("/apps/crm");
  });

  it("adds its embedding back to an address, replacing the one it had", () => {
    expect(embeddedAddress("/w/home/apps/crm?tab=notes", "panel", "layer")).toBe("/w/home/apps/crm?tab=notes&in=panel&on=layer");
    expect(embeddedAddress("/w/home/apps/crm?in=panel&on=layer", "panel")).toBe("/w/home/apps/crm?in=panel");
  });

  // A template's draft opens in the bar, in a frame, so its note for the first load waits in the tab's session storage.
  describe("a note left for its next load", () => {
    const storageOf = () => {
      const kept = new Map();
      return { kept, storage: { setItem: (key, value) => kept.set(key, value), getItem: (key) => kept.get(key) ?? null, removeItem: (key) => kept.delete(key) } };
    };

    it("is taken once", () => {
      const { storage } = storageOf();
      leaveNotice("crm", { text: "CRM is ready as a draft.", color: "error" }, storage);
      expect([takeNotice("crm", storage), takeNotice("crm", storage)]).toEqual([{ text: "CRM is ready as a draft.", color: "error" }, null]);
    });

    it("is taken only by its own app", () => {
      const { storage } = storageOf();
      leaveNotice("crm", { text: "CRM is ready as a draft.", color: "error" }, storage);
      expect(takeNotice("other", storage)).toBeNull();
    });

    it("is nothing when what's kept isn't a note", () => {
      const { kept, storage } = storageOf();
      kept.set("mercbot.appNotice.crm", "{nope");
      expect(takeNotice("crm", storage)).toBeNull();
    });

    it("is nothing when the tab's storage can't be read", () => {
      expect(takeNotice("crm", { getItem: () => { throw new Error("private browsing"); } })).toBeNull();
    });
  });
});

describe("an embedded app's messages", () => {
  it("go to its own origin only", () => {
    const parent = { postMessage: vi.fn() };
    tellParent({ action: "close", slug: "crm" }, { parent, location: { origin: "https://here.test" } });
    expect(parent.postMessage).toHaveBeenCalledWith({ source: "mercbot-app", action: "close", slug: "crm" }, "https://here.test");
  });

  it("are heard only from this origin, from one of the page's own app frames, and only as an app's", () => {
    let hear = null;
    const view = { location: { origin: "https://here.test" }, addEventListener: (_type, fn) => (hear = fn), removeEventListener: vi.fn() };
    const crm = {};
    const heard = [];
    const stop = listenToApps((message, slug) => heard.push([slug, message.action]), () => new Map([["crm", crm]]), view);
    hear({ origin: "https://here.test", source: crm, data: { source: "mercbot-app", action: "close" } });
    hear({ origin: "https://evil.test", source: crm, data: { source: "mercbot-app", action: "close" } });
    hear({ origin: "https://here.test", source: {}, data: { source: "mercbot-app", action: "close" } });
    hear({ origin: "https://here.test", source: crm, data: { source: "someone", action: "close" } });
    hear({ origin: "https://here.test", source: crm, data: { source: "mercbot-app", action: "navigate" } });
    expect(heard).toEqual([["crm", "close"]]);
    stop();
    expect(view.removeEventListener).toHaveBeenCalledWith("message", hear);
  });

  it("ask to go only to a path in Mercbot", () => {
    expect([pathToGo("/w/home?chat=4"), pathToGo("//evil.test/x"), pathToGo("https://evil.test"), pathToGo(7)]).toEqual(["/w/home?chat=4", "", "", ""]);
    // A backslash reads as a slash in a URL: "/\\evil.test" took the page to "//evil.test", out of the home.
    expect([pathToGo("/\\evil.test"), pathToGo("/w/home\\..\\x"), pathToGo("/w/home?q=a\\b")]).toEqual(["", "", ""]);
  });

  it("have no page to go to outside a frame", () => {
    const view = { location: { origin: "https://here.test" } };
    view.parent = view;
    expect(tellParent({ action: "go", slug: "crm", path: "/w/home" }, view)).toBe(false);
  });
});

// The page around an app kept open already says which copy this is ("Test", "Development"): the app's frame shows no
// second one of its own (JSKIT's environment banner, on every page the shell boots), and a page of its own keeps it.
describe("the environment's banner on an app page", () => {
  const page = () => {
    const banner = { remove: vi.fn() };
    return { banner, document: { getElementById: (id) => (id === "jskit-app-environment-banner" ? banner : null) } };
  };

  it("goes from an app in a frame of the home's page, so the page shows one", () => {
    const { banner, document } = page();
    withoutFramedBanner("panel", document);
    expect(banner.remove).toHaveBeenCalledTimes(1);
  });

  it("stays on an app opened as a page of its own", () => {
    const { banner, document } = page();
    withoutFramedBanner("", document);
    expect(banner.remove).not.toHaveBeenCalled();
  });
});
