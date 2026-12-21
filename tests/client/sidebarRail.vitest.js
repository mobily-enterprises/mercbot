import { describe, expect, it, vi } from "vitest";
import { buildSidebarModel, toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { rule, stylesOf } from "./componentStyles.js";
import { childrenIn, elements, rendered } from "./ssrRendered.js";

// The compact rail's faces: each face's button is named for its chat, person or bot, and a chat with news says so in
// that name, since a button's name is all a screen reader reads of it, not the dot inside. The sidebar's own entries are
// stand-ins.
const stub = vi.hoisted(() => (vue, name) => ({ default: vue.defineComponent({ name, inheritAttrs: false, setup: () => () => vue.h("div", { "data-stub": name }) }) }));
vi.mock("../../src/components/mercbot/MercbotHomeSwitcher.vue", async () => stub(await import("vue"), "MercbotHomeSwitcher"));
vi.mock("../../src/components/mercbot/MercbotAccountMenu.vue", async () => stub(await import("vue"), "MercbotAccountMenu"));
vi.mock("../../src/components/files/MercbotFilesEntry.vue", async () => stub(await import("vue"), "MercbotFilesEntry"));
vi.mock("../../src/components/apps/MercbotAppsEntry.vue", async () => stub(await import("vue"), "MercbotAppsEntry"));
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref } = await import("vue");
  return { usePinnedApps: () => ({ pinned: ref([]), open: () => {} }) };
});
const { default: MercbotSidebar } = await import("../../src/components/mercbot/MercbotSidebar.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const BEN = { userId: "2", name: "Ben Rossi" };
const room = (id, title, unread) => toChatRow({
  id, kind: "public", title, everyone: false, directBotId: null, archivedAt: null, lastActivityAt: `2026-11-22T10:1${id}:00.000Z`,
  people: [ANNA, BEN], bots: [], latest: null, place: { pinPosition: null, sectionId: null, hidden: false, unread }
});
/**
 * Anna's sidebar's HTML, compact (the rail, 72px) or full (280px), listing `chats`, with the home's people and bots
 * (`members`: none, or null while they load).
 */
const sidebar = async ({ chats = [], members = [], compact = true } = {}) => (await rendered(MercbotSidebar, {
  model: buildSidebarModel({ publicRooms: [], chats, sections: [], people: members, bots: members, me: "1" }), sections: [], me: "1", width: compact ? 72 : 280,
  displayName: "Anna Rossi", initials: "AR", compact
})).html;

describe("the compact rail", () => {
  it("names a face whose chat has news as unread, and the others by their name alone", async () => {
    const chats = [room("2", "Kitchen reno", true), room("3", "Garden", false)];
    const html = await sidebar({ chats });
    const names = [...html.matchAll(/<button type="button" class="mb-bot[^"]*"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(names, "newest first").toEqual(["Garden", "Kitchen reno, unread"]);
  });

  it("holds the people's and bots' faces in their shape while the home's members load", async () => {
    const chats = [room("2", "Kitchen reno", false)];
    const html = await sidebar({ chats, members: null });
    const names = [...html.matchAll(/<button type="button" class="mb-bot[^"]*"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(names, "the rooms already read show").toEqual(["Kitchen reno"]);
    expect(elements(html, /aria-busy/u)).toEqual([{ class: "mb-rail-list__loading", "aria-busy": "true", "aria-label": "Loading people and bots" }]);
    expect(childrenIn(html, /aria-label="Loading people and bots"/u), "two faces' placeholders").toHaveLength(2);
  });

  // The owner's report (20 Dec 2026): dragged into the rail, the sidebar had no way back but Ctrl+B.
  it("can be widened again: its edge drags, and a button at its foot shows the full sidebar", async () => {
    const html = await sidebar();
    expect(elements(html, /aria-label="Resize sidebar"/u)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Show the full sidebar"/u);
  });

  // Its handle hangs 4px past the sidebar's edge, over where an open app's layer starts (MercbotAppSwitcher.vue, z-index
  // 15): under it, an open app took most of the handle.
  it("keeps its edge's handle above an open app, so all of it can be grabbed", () => {
    const handle = Number(rule(stylesOf("MercbotSidebar.vue"), ".mb-sidebar__resize")["z-index"]);
    const appLayer = Number(rule(stylesOf("MercbotAppSwitcher.vue"), ".mb-switcher__layer")["z-index"]);
    expect(handle).toBeGreaterThan(appLayer);
  });

  it("keeps the sidebar's places and buttons in the order the full sidebar has them: BotApp Center, Home files; Connect accounts alone", async () => {
    const order = async (compact) => {
      const html = await sidebar({ compact });
      return {
        places: [...html.matchAll(/data-stub="(MercbotAppsEntry|MercbotFilesEntry)"/gu)].map(([, name]) => name),
        buttons: [...html.matchAll(/aria-label="(Skills|Connect accounts)"/gu)].map(([, label]) => label)
      };
    };
    const full = await order(false);
    // Connect apps says its name at rest, not only on a hover a touch screen never has (UX pass).
    expect(await sidebar({ compact: false })).toMatch(/<span class="mb-apps__label"[^>]*>Connect accounts<\/span>/u);
    expect(full).toEqual({ places: ["MercbotAppsEntry", "MercbotFilesEntry"], buttons: ["Connect accounts"] });
    expect(await order(true), "the rail as the full sidebar").toEqual(full);
  });
  // The rail at a short window (the owner's report, 7 Dec: a 627 by 610px window): faces without names in a box a few
  // faces high, between BotApp Center with the pinned apps above it and the account's buttons below, with a scrollbar of
  // its own that left a 54px face 40px and scrolled it sideways too.
  it("names each face under it, as Material 3's rail labels each destination", async () => {
    const chats = [room("2", "Kitchen reno", true), room("3", "Garden", false)];
    const html = await sidebar({ chats });
    const names = [...html.matchAll(/<span class="mb-bot__name" aria-hidden="true">([^<]*)<\/span>/gu)].map(([, name]) => name);
    expect(names).toEqual(["Garden", "Kitchen reno"]);
  });

  it("scrolls BotApp Center and Home files with the faces, leaving only the home switcher above them", async () => {
    const html = await sidebar({ chats: [room("2", "Kitchen reno", false)] });
    const region = /<div class="mb-sidebar__bots">([\s\S]*)<div class="mb-sidebar__rail-bottom">/u.exec(html)?.[1] ?? "";
    expect([...region.matchAll(/data-stub="(MercbotAppsEntry|MercbotFilesEntry)"|aria-label="(Kitchen reno)"/gu)].map(([, place, face]) => place || face))
      .toEqual(["MercbotAppsEntry", "MercbotFilesEntry", "Kitchen reno"]);
  });

  // Read from the component's own styles (the client tests draw none); tests/e2e/shell-sizes.spec.ts measures it in a
  // browser at every width.
  it("never scrolls the faces sideways, nor gives a scrollbar their width", () => {
    const css = stylesOf("MercbotSidebar.vue");
    expect([
      rule(css, ".mb-sidebar--rail .mb-sidebar__bots")["overflow-x"],
      rule(css, ".mb-sidebar--rail .mb-sidebar__bots")["scrollbar-width"],
      rule(css, ".mb-sidebar--rail .mb-sidebar__bots::-webkit-scrollbar").display
    ]).toEqual(["hidden", "none", "none"]);
  });
});
