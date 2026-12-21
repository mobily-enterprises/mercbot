import { describe, expect, it, vi } from "vitest";
import { buildSidebarModel } from "../../src/components/mercbot/chatDirectory.js";
import { elements, rendered, textOf } from "./ssrRendered.js";

// Outside services (Gmail, GitHub, Drive…) are connected accounts, and the place they're connected is Connect accounts:
// "apps" is the home's own BotApps alone. The sidebar's pill, the window it opens and the search palette's command all
// say Connect accounts. The sidebar's other entries and the window's list are stand-ins.
const stub = vi.hoisted(() => (vue, name) => ({ default: vue.defineComponent({ name, inheritAttrs: false, setup: () => () => vue.h("div", { "data-stub": name }) }) }));
vi.mock("../../src/components/mercbot/MercbotHomeSwitcher.vue", async () => stub(await import("vue"), "MercbotHomeSwitcher"));
vi.mock("../../src/components/mercbot/MercbotAccountMenu.vue", async () => stub(await import("vue"), "MercbotAccountMenu"));
vi.mock("../../src/components/files/MercbotFilesEntry.vue", async () => stub(await import("vue"), "MercbotFilesEntry"));
vi.mock("../../src/components/apps/MercbotAppsEntry.vue", async () => stub(await import("vue"), "MercbotAppsEntry"));
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref } = await import("vue");
  return { usePinnedApps: () => ({ pinned: ref([]), open: () => {} }) };
});
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: new Proxy({ list: async () => ({ plugins: [], skills: [], managesHome: true }) }, { get: (api, name) => api[name] || (async () => ({})) }),
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The window's dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));

const { default: MercbotSidebar } = await import("../../src/components/mercbot/MercbotSidebar.vue");
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");
const { paletteCommands } = await import("../../src/components/mercbot/paletteEntries.js");

/** Anna's sidebar's HTML, full (280px) or the compact rail (72px). */
const sidebar = async (compact) => (await rendered(MercbotSidebar, {
  model: buildSidebarModel({ publicRooms: [], chats: [], sections: [], people: [], bots: [], me: "1" }), sections: [], me: "1",
  width: compact ? 72 : 280, displayName: "Anna Rossi", initials: "AR", compact
})).html;

describe("Connect accounts' name", () => {
  it("is the sidebar's pill, said on it and as its name, and the rail's button", async () => {
    const full = await sidebar(false);
    const pill = elements(full, /class="mb-apps mb-apps--named"/u);
    expect([pill.map((button) => button["aria-label"]), textOf(/<span class="mb-apps__label"[^>]*>([^<]*)<\/span>/u.exec(full)[1])])
      .toEqual([["Connect accounts"], "Connect accounts"]);
    expect(elements(await sidebar(true), /aria-label="Connect (accounts|apps)"/u).map((button) => button["aria-label"])).toEqual(["Connect accounts"]);
  });

  it("is the window's title, and the dialog's name", async () => {
    const { html } = await rendered(MercbotAppsModal, { modelValue: true });
    expect([textOf(/<h2 class="mb-ctemp__title">([\s\S]*?)<\/h2>/u.exec(html)[1]), elements(html, /class="v-dialog"/u)[0]?.["aria-label"]])
      .toEqual(["Connect accounts", "Connect accounts"]);
  });

  it("is the search palette's command, under Search accounts and skills", () => {
    const command = paletteCommands({ settingsSections: [], theme: "system" }).find(({ id }) => id === "connectApps");
    expect([command.title, command.category]).toEqual(["Connect accounts", "Search accounts and skills"]);
  });
});
