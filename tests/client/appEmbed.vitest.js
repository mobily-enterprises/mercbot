import { describe, expect, it, vi } from "vitest";
import { embedMode, embeddedAddress, keptPath, listenToApps, openAppWindow, pathToGo, tellParent } from "../../src/components/apps/appEmbed.js";

// An app kept open beside the chats or over them, or in a window of its own (D-185): the same app page, told where it
// runs by its address, talking to the home's page around it with small messages from its own origin only.
const framed = { get self() { return 1; }, get top() { return 2; } };
const whole = { get self() { return 1; }, get top() { return 1; } };

describe("where an app page runs", () => {
  it("is a panel only in a frame, and a window only outside one", () => {
    expect(embedMode({ search: "?in=panel", view: framed })).toEqual({ mode: "panel", on: "computer" });
    expect(embedMode({ search: "?in=panel&on=phone", view: framed })).toEqual({ mode: "panel", on: "phone" });
    expect(embedMode({ search: "?in=panel", view: whole })).toEqual({ mode: "", on: "" }, "a panel's address opened as a page is a page");
    expect(embedMode({ search: "?in=window", view: whole })).toEqual({ mode: "window", on: "computer" });
    expect(embedMode({ search: "?in=window", view: framed })).toEqual({ mode: "", on: "" });
    expect(embedMode({ search: "", view: framed })).toEqual({ mode: "", on: "" });
  });

  it("keeps its screen's address without its embedding, and adds it back for a panel or a window", () => {
    expect(keptPath("/apps/crm/deal/7", { in: "panel", on: "phone", tab: "notes" })).toBe("/apps/crm/deal/7?tab=notes");
    expect(keptPath("/apps/crm", { in: "panel" })).toBe("/apps/crm");
    expect(embeddedAddress("/w/home/apps/crm?tab=notes", "panel", "phone")).toBe("/w/home/apps/crm?tab=notes&in=panel&on=phone");
    expect(embeddedAddress("/w/home/apps/crm?in=panel&on=phone", "window")).toBe("/w/home/apps/crm?in=window");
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

  it("from a window of its own go to the page that opened it, while it's open", () => {
    const opener = { postMessage: vi.fn(), closed: false };
    const view = { opener, location: { origin: "https://here.test" } };
    view.parent = view;
    expect(tellParent({ action: "go", slug: "crm", path: "/w/home?chat=4" }, view)).toBe(true);
    expect(opener.postMessage).toHaveBeenCalledWith({ source: "mercbot-app", action: "go", slug: "crm", path: "/w/home?chat=4" }, "https://here.test");
    opener.closed = true;
    expect(tellParent({ action: "go", slug: "crm", path: "/w/home" }, view)).toBe(false);
  });

  it("from windows are heard by their window's name, and a place to go is only a path in Mercbot", () => {
    let hear = null;
    const view = { location: { origin: "https://here.test" }, addEventListener: (_type, fn) => (hear = fn), removeEventListener: vi.fn() };
    const heard = [];
    listenToApps((message, slug) => heard.push([slug, message.action]), null, view);
    hear({ origin: "https://here.test", source: { name: "mercbot-app-crm" }, data: { source: "mercbot-app", action: "go", path: "/w/home" } });
    hear({ origin: "https://here.test", source: { name: "another" }, data: { source: "mercbot-app", action: "go", path: "/w/home" } });
    expect(heard).toEqual([["crm", "go"]]);
    expect([pathToGo("/w/home?chat=4"), pathToGo("//evil.test/x"), pathToGo("https://evil.test"), pathToGo(7)]).toEqual(["/w/home?chat=4", "", "", ""]);
  });

  it("open a window of its own, one per app", () => {
    const view = { open: vi.fn(() => "win") };
    expect(openAppWindow("/w/home/apps/crm", "crm", view)).toBe("win");
    expect(view.open).toHaveBeenCalledWith("/w/home/apps/crm?in=window", "mercbot-app-crm", "popup,width=480,height=820");
  });
});
