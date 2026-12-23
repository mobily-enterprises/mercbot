import { effectScope, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { LIVE_MOST, OPEN_MOST, backToBar, besideChats, closed, knownOnly, liveSlugs, neighbourOf, noApps, opened, opensInPlace, readOpenApps, shown, told, useOpenApps } from "../../src/components/apps/useOpenApps.js";

// The apps kept open in the bar (D-185, D-202), per home on each device: in the order they were opened, the one on show,
// the one beside the chats, each one's last screen, at most eight, the four used last kept loaded.
const app = (slug) => ({ slug, name: slug.toUpperCase(), icon: "star", color: "blue" });
const openAll = (slugs) => slugs.reduce((state, slug, index) => opened(state, app(slug), index + 1), noApps());

describe("open apps", () => {
  it("are kept in the order they were opened, the last opened on show, each at its first screen", () => {
    const state = openAll(["crm", "todos"]);
    expect(state.apps.map((each) => [each.slug, each.path])).toEqual([["crm", "/apps/crm"], ["todos", "/apps/todos"]]);
    expect(state.active).toBe("todos");
  });

  it("opened again keep their place and their last screen, and come back on show", () => {
    const moved = told(openAll(["crm", "todos"]), "crm", { path: "/apps/crm/deal/7", name: "", icon: "handshake" });
    const again = opened(moved, { slug: "crm" }, 9);
    expect(again.apps.map((each) => each.slug)).toEqual(["crm", "todos"]);
    expect(again.apps[0]).toMatchObject({ path: "/apps/crm/deal/7", name: "CRM", icon: "handshake", usedAt: 9 });
    expect(again.active).toBe("crm");
  });

  // What an app says about its screen becomes its frame's address: only a path inside that app counts.
  it("keep a screen an app tells only when it's a path inside that app", () => {
    const start = openAll(["crm"]);
    const at = (path) => told(start, "crm", { path }).apps[0].path;
    expect(at("/apps/crm/deal/7?tab=notes")).toBe("/apps/crm/deal/7?tab=notes");
    expect(at("/apps/crm")).toBe("/apps/crm");
    for (const path of ["/apps/other/x", "/apps/crmx", "//evil.test/apps/crm", "/apps/crm\\..\\..\\settings", "https://evil.test/apps/crm", "/settings"]) {
      expect(at(path), path).toBe("/apps/crm");
    }
    // A dot segment, written or percent-encoded, is a step up the address the browser takes: out of the app, the home.
    for (const path of ["/apps/crm/../../settings", "/apps/crm/%2e%2E/%2E./../other/apps/x", "/apps/crm/./..", "/apps/crm/..?tab=x"]) {
      expect(at(path), path).toBe("/apps/crm");
    }
    expect(at("/apps/crm/deal/7?q=../x"), "dots in the query are only words").toBe("/apps/crm/deal/7?q=../x");
  });

  it("are at most eight: past that, the one used longest ago goes", () => {
    const slugs = Array.from({ length: OPEN_MOST + 1 }, (_value, index) => `app${index}`);
    expect(openAll(slugs).apps.map((each) => each.slug)).toEqual(slugs.slice(1));
  });

  it("keep the four used last loaded", () => {
    const state = shown(openAll(["a", "b", "c", "d", "e", "f"]), "a", 99);
    expect(LIVE_MOST).toBe(4);
    expect([...liveSlugs(state)].sort()).toEqual(["a", "d", "e", "f"]);
  });

  it("closed go, and closing the one on show shows the chats, not another app", () => {
    const state = closed(openAll(["crm", "todos"]), "todos");
    expect(state).toMatchObject({ active: "" });
    expect(state.apps.map((each) => each.slug)).toEqual(["crm"]);
    expect(shown(state, "", 5).active).toBe("");
    expect(shown(state, "nope", 5).active, "an app not open is never shown").toBe("");
  });
});

describe("an open app beside the chats (D-202, a computer's)", () => {
  // Each open app is in one place: on show on its own screen (active), beside the chats (beside), or only in the bar.
  it("is one at a time: keeping another there swaps them, and the one moved there leaves its own screen", () => {
    const start = shown(openAll(["crm", "todos"]), "crm", 5);
    const crmBeside = besideChats(start, "crm");
    expect([crmBeside.active, crmBeside.beside]).toEqual(["", "crm"]);
    const swapped = besideChats(shown(crmBeside, "todos", 6), "todos");
    expect([swapped.active, swapped.beside]).toEqual(["", "todos"]);
    expect(besideChats(start, "gone").beside, "an app not open is never beside").toBe("");
  });

  it("goes back to the bar, still open, and opening it again shows it on its own screen instead", () => {
    const beside = besideChats(openAll(["crm"]), "crm");
    const back = backToBar(beside);
    expect([back.active, back.beside, back.apps.map((each) => each.slug)]).toEqual(["", "", ["crm"]]);
    const again = opened(beside, { slug: "crm" }, 9);
    expect([again.active, again.beside]).toEqual(["crm", ""]);
  });

  it("closed, leaves no app beside the chats; closing another leaves it there", () => {
    const beside = besideChats(openAll(["crm", "todos"]), "crm");
    expect(closed(beside, "crm").beside).toBe("");
    expect(closed(beside, "todos").beside).toBe("crm");
  });
});

describe("open apps the home no longer has (D-202)", () => {
  // An app removed (here, in its own screen, or on another device) or a slug this device kept that the home never had
  // leaves the bar once the home's apps are read, from its screen and from beside the chats too.
  it("leave the bar, and their screen and their place beside the chats", () => {
    const state = besideChats(shown(openAll(["crm", "todos", "trips"]), "todos", 9), "crm");
    expect(knownOnly(state, [app("trips")])).toEqual({ apps: [state.apps[2]], active: "", beside: "" });
    expect(knownOnly(state, ["crm", "todos", "trips", "other"].map(app))).toEqual(state);
  });

  // A read that started at `since` may not know an app opened or shown since then (made while it ran).
  it("keep one missing from a read that started before it was opened or shown, and drop one opened before the read", () => {
    const state = openAll(["crm", "todos", "trips"]);
    expect(knownOnly(state, [app("crm")], 3).apps.map((each) => each.slug)).toEqual(["crm", "trips"]);
  });
});

describe("open apps changed since they were opened (bug 61)", () => {
  // The bar keeps each open app's look from when it was opened; once the home's apps are read, each takes the app's
  // name, icon, colour and picture as the server has them, a picture taken away included.
  it("show the name, icon, colour and picture the home's apps were read with", () => {
    const state = opened(openAll(["crm", "todos"]), { ...app("crm"), picture: "apps/crm/tile.png" }, 3, "/apps/crm/deal/7");
    const read = [{ slug: "crm", name: "Clients", icon: "handshake", color: "green", picture: null }, app("todos")];
    expect(knownOnly(state, read).apps.map(({ slug, name, icon, color, picture }) => ({ slug, name, icon, color, picture }))).toEqual([
      { slug: "crm", name: "Clients", icon: "handshake", color: "green", picture: "" },
      { slug: "todos", name: "TODOS", icon: "star", color: "blue", picture: "" }
    ]);
  });
});

describe("the bar's keyboard focus (D-202)", () => {
  // Closing the app whose button has the focus moves it to the next app in the bar, else the one before, else the chats.
  it("goes from a closed app to the next one, else the one before, else the chats", () => {
    const apps = openAll(["crm", "todos", "trips"]).apps;
    expect(neighbourOf(apps, "todos")).toBe("trips");
    expect(neighbourOf(apps, "trips")).toBe("todos");
    expect(neighbourOf(apps.slice(0, 1), "crm")).toBe("");
  });
});

describe("a click that opens an app the one way (D-202)", () => {
  const click = (change = {}) => ({ defaultPrevented: false, button: 0, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...change });
  it("opens it here when nothing inside took it and it asks for no other tab or window", () => {
    expect(opensInPlace(click())).toBe(true);
  });

  it("leaves a click a control inside took (an BotApp Center tile's menu) and one asking for another tab or window", () => {
    expect(opensInPlace(click({ defaultPrevented: true })), "the tile's menu").toBe(false);
    for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) expect(opensInPlace(click({ [key]: true })), key).toBe(false);
    expect(opensInPlace(click({ button: 1 })), "the middle button").toBe(false);
  });
});

describe("open apps kept on a device", () => {
  const storage = (value) => ({ getItem: () => value });
  it("are each home's own, and what isn't a list of apps is ignored", () => {
    const kept = JSON.stringify({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }, { slug: 4 }], active: "gone" });
    expect(readOpenApps("home", storage(kept))).toEqual({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }], active: "", beside: "" });
    const besideKept = JSON.stringify({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }], active: "", beside: "crm" });
    expect(readOpenApps("home", storage(besideKept)).beside).toBe("crm");
    expect(readOpenApps("home", storage(JSON.stringify({ apps: [], active: "", beside: "gone" }))).beside, "only an open app is kept beside").toBe("");
    expect(readOpenApps("home", storage("{nope"))).toEqual(noApps());
    expect(readOpenApps("home", storage(null))).toEqual(noApps());
    expect(readOpenApps("home", { getItem: () => { throw new Error("private browsing"); } })).toEqual(noApps());
  });

  // A kept app's path becomes its frame's address: one that isn't a screen of that app, or a slug that isn't an app's, is
  // dropped, as an app's own word about its screen is (told).
  it("keep only apps whose kept screen is inside that app", () => {
    const outside = [
      { slug: "crm", path: "/settings", usedAt: 1 },
      { slug: "crm", path: "/apps/crm/../../../other/apps/crm", usedAt: 2 },
      { slug: "x/../..", path: "/apps/x/../..", usedAt: 3 },
      { slug: "todos", path: "/apps/todos?chat=1", usedAt: 4 }
    ];
    expect(readOpenApps("home", storage(JSON.stringify({ apps: outside, active: "crm" })))).toEqual({ apps: [outside[3]], active: "", beside: "" });
  });

  it("are opened only at a screen inside the app", () => {
    expect(opened(noApps(), app("crm"), 1, "/apps/crm/../../settings").apps[0].path).toBe("/apps/crm");
    expect(opened(noApps(), app("crm"), 1, "/apps/crm/deal/7?chat=1").apps[0].path).toBe("/apps/crm/deal/7?chat=1");
  });

  // The first to read a home's open apps is a screen (the sidebar), which closes when the person opens BotApp Center or an
  // app's own page; what's opened after that (an BotApp Center tile's app) is kept all the same.
  it("go on being kept after the screen that first read them has closed", async () => {
    const saved = new Map();
    vi.stubGlobal("localStorage", { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) });
    const screen = effectScope();
    screen.run(() => useOpenApps("kept"));
    screen.stop();
    useOpenApps("kept").open(app("crm"));
    await nextTick();
    expect(JSON.parse(saved.get("mercbot.openApps.kept"))).toMatchObject({ apps: [{ slug: "crm" }], active: "crm" });
  });
});
