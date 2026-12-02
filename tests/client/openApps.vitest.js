import { effectScope, nextTick } from "vue";
import { describe, expect, it, vi } from "vitest";
import { LIVE_MOST, OPEN_MOST, backToBar, besideChats, closed, liveSlugs, noApps, opened, readOpenApps, shown, told, useOpenApps } from "../../src/components/apps/useOpenApps.js";

// The apps kept open beside the chats or over them (D-185), per home on each device: in the order they were opened,
// the one on show, each one's last screen, at most eight, the four used last kept loaded.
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

  // What an app says about its screen becomes its frame's and its window's address: only a path inside that app counts.
  it("keep a screen an app tells only when it's a path inside that app", () => {
    const start = openAll(["crm"]);
    const at = (path) => told(start, "crm", { path }).apps[0].path;
    expect(at("/apps/crm/deal/7?tab=notes")).toBe("/apps/crm/deal/7?tab=notes");
    expect(at("/apps/crm")).toBe("/apps/crm");
    for (const path of ["/apps/other/x", "/apps/crmx", "//evil.test/apps/crm", "/apps/crm\\..\\..\\settings", "https://evil.test/apps/crm", "/settings"]) {
      expect(at(path), path).toBe("/apps/crm");
    }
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
    expect(shown(state, "nope", 5).active).toBe("", "an app not open is never shown");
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
    expect(besideChats(start, "gone").beside).toBe("", "an app not open is never beside");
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

describe("open apps kept on a device", () => {
  const storage = (value) => ({ getItem: () => value });
  it("are each home's own, and what isn't a list of apps is ignored", () => {
    const kept = JSON.stringify({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }, { slug: 4 }], active: "gone" });
    expect(readOpenApps("home", storage(kept))).toEqual({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }], active: "", beside: "" });
    const besideKept = JSON.stringify({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }], active: "", beside: "crm" });
    expect(readOpenApps("home", storage(besideKept)).beside).toBe("crm");
    expect(readOpenApps("home", storage(JSON.stringify({ apps: [], active: "", beside: "gone" }))).beside).toBe("", "only an open app is kept beside");
    expect(readOpenApps("home", storage("{nope"))).toEqual(noApps());
    expect(readOpenApps("home", storage(null))).toEqual(noApps());
    expect(readOpenApps("home", { getItem: () => { throw new Error("private browsing"); } })).toEqual(noApps());
  });

  // The first to read a home's open apps is a screen (the sidebar), which closes when the person opens App Center or an
  // app's own page; what's opened after that (an app's "Open beside chats") is kept all the same.
  it("go on being kept after the screen that first read them has closed", async () => {
    const saved = new Map();
    vi.stubGlobal("localStorage", { getItem: (key) => saved.get(key) ?? null, setItem: (key, value) => saved.set(key, value) });
    try {
      const screen = effectScope();
      screen.run(() => useOpenApps("kept"));
      screen.stop();
      useOpenApps("kept").open(app("crm"));
      await nextTick();
      expect(JSON.parse(saved.get("mercbot.openApps.kept"))).toMatchObject({ apps: [{ slug: "crm" }], active: "crm" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
