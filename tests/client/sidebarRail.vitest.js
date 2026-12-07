import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildSidebarModel, toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { rendered } from "./ssrRendered.js";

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
    const loading = /<li class="mb-rail-list__loading"[^>]*>[\s\S]*?<\/li>/u.exec(html)?.[0] ?? "";
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('aria-label="Loading people and bots"');
    expect(loading.match(/v-skeleton-loader /gu)).toHaveLength(2);
  });

  it("keeps the sidebar's places and buttons in the order the full sidebar has them: BotApp Center, Home files; Skills, Connect apps", async () => {
    const order = async (compact) => {
      const html = await sidebar({ compact });
      return {
        places: [...html.matchAll(/data-stub="(MercbotAppsEntry|MercbotFilesEntry)"/gu)].map(([, name]) => name),
        buttons: [...html.matchAll(/aria-label="(Skills|Connect apps)"/gu)].map(([, label]) => label)
      };
    };
    const full = await order(false);
    // Connect apps says its name at rest, not only on a hover a touch screen never has (UX pass).
    expect(await sidebar({ compact: false })).toMatch(/<span class="mb-apps__label"[^>]*>Connect apps<\/span>/u);
    expect(full).toEqual({ places: ["MercbotAppsEntry", "MercbotFilesEntry"], buttons: ["Skills", "Connect apps"] });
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

  it("never scrolls the faces sideways, nor gives a scrollbar their width", () => {
    const source = readFileSync(new URL("../../src/components/mercbot/MercbotSidebar.vue", import.meta.url), "utf8");
    const rule = /\.mb-sidebar--rail \.mb-sidebar__bots \{([^}]*)\}/u.exec(source)?.[1].replace(/\s+/gu, " ").trim();
    expect(rule).toBe("padding: 8px 8px 24px; overflow-x: hidden; scrollbar-width: none;");
  });
});
