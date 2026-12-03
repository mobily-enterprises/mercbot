import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { buildSidebarModel, toChatRow } from "../../src/components/mercbot/chatDirectory.js";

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

describe("the compact rail", () => {
  it("names a face whose chat has news as unread, and the others by their name alone", async () => {
    const chats = [room("2", "Kitchen reno", true), room("3", "Garden", false)];
    const app = createSSRApp({ render: () => h(MercbotSidebar, {
      model: buildSidebarModel({ publicRooms: [], chats, sections: [], people: [], bots: [], me: "1" }), sections: [], me: "1", width: 72,
      displayName: "Anna Rossi", initials: "AR", compact: true
    }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    const names = [...html.matchAll(/<button type="button" class="mb-bot[^"]*"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(names, "newest first").toEqual(["Garden", "Kitchen reno, unread"]);
  });

  it("holds the people's and bots' faces in their shape while the home's members load", async () => {
    const chats = [room("2", "Kitchen reno", false)];
    const app = createSSRApp({ render: () => h(MercbotSidebar, {
      model: buildSidebarModel({ publicRooms: [], chats, sections: [], people: null, bots: null, me: "1" }), sections: [], me: "1", width: 72,
      displayName: "Anna Rossi", initials: "AR", compact: true
    }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    const names = [...html.matchAll(/<button type="button" class="mb-bot[^"]*"[^>]*aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(names, "the rooms already read show").toEqual(["Kitchen reno"]);
    const loading = /<li class="mb-rail-list__loading"[^>]*>[\s\S]*?<\/li>/u.exec(html)?.[0] ?? "";
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('aria-label="Loading people and bots"');
    expect(loading.match(/v-skeleton-loader /gu)).toHaveLength(2);
  });

  it("keeps the sidebar's places and buttons in the order the full sidebar has them: BotApp Center, Home files; Skills, Connect apps", async () => {
    const order = async (compact) => {
      const app = createSSRApp({ render: () => h(MercbotSidebar, {
        model: buildSidebarModel({ publicRooms: [], chats: [], sections: [], people: [], bots: [], me: "1" }), sections: [], me: "1", width: compact ? 72 : 280,
        displayName: "Anna Rossi", initials: "AR", compact
      }) });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      const html = await renderToString(app);
      return {
        places: [...html.matchAll(/data-stub="(MercbotAppsEntry|MercbotFilesEntry)"/gu)].map(([, name]) => name),
        buttons: [...html.matchAll(/aria-label="(Skills|Connect apps)"/gu)].map(([, label]) => label)
      };
    };
    const full = await order(false);
    // Connect apps says its name at rest, not only on a hover a touch screen never has (UX pass).
    const app = createSSRApp({ render: () => h(MercbotSidebar, {
      model: buildSidebarModel({ publicRooms: [], chats: [], sections: [], people: [], bots: [], me: "1" }), sections: [], me: "1", width: 280,
      displayName: "Anna Rossi", initials: "AR", compact: false
    }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    expect(await renderToString(app)).toMatch(/<span class="mb-apps__label"[^>]*>Connect apps<\/span>/u);
    expect(full).toEqual({ places: ["MercbotAppsEntry", "MercbotFilesEntry"], buttons: ["Skills", "Connect apps"] });
    expect(await order(true), "the rail as the full sidebar").toEqual(full);
  });
});
