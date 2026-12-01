import { describe, expect, it } from "vitest";
import { LIVE_MOST, OPEN_MOST, closed, liveSlugs, noApps, opened, readOpenApps, shown, told } from "../../src/components/apps/useOpenApps.js";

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

describe("open apps kept on a device", () => {
  const storage = (value) => ({ getItem: () => value });
  it("are each home's own, and what isn't a list of apps is ignored", () => {
    const kept = JSON.stringify({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }, { slug: 4 }], active: "gone" });
    expect(readOpenApps("home", storage(kept))).toEqual({ apps: [{ slug: "crm", path: "/apps/crm", usedAt: 1 }], active: "" });
    expect(readOpenApps("home", storage("{nope"))).toEqual(noApps());
    expect(readOpenApps("home", storage(null))).toEqual(noApps());
    expect(readOpenApps("home", { getItem: () => { throw new Error("private browsing"); } })).toEqual(noApps());
  });
});
