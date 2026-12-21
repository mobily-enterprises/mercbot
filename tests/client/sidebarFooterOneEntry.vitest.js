import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { buildSidebarModel } from "../../src/components/mercbot/chatDirectory.js";
import { elements, rendered, textOf } from "./ssrRendered.js";

// The sidebar's footer has one entry besides the account button: Connect accounts, whose window holds Your accounts and
// skills. Skills has no button of its own there; the search palette's Skills opens that window on its skills page. The
// sidebar's other entries and the window's list are stand-ins.
const stub = vi.hoisted(() => (vue, name) => ({ default: vue.defineComponent({ name, inheritAttrs: false, setup: () => () => vue.h("div", { "data-stub": name }) }) }));
vi.mock("../../src/components/mercbot/MercbotHomeSwitcher.vue", async () => stub(await import("vue"), "MercbotHomeSwitcher"));
vi.mock("../../src/components/mercbot/MercbotAccountMenu.vue", async () => stub(await import("vue"), "MercbotAccountMenu"));
vi.mock("../../src/components/files/MercbotFilesEntry.vue", async () => stub(await import("vue"), "MercbotFilesEntry"));
vi.mock("../../src/components/apps/MercbotAppsEntry.vue", async () => stub(await import("vue"), "MercbotAppsEntry"));
vi.mock("../../src/components/apps/usePinnedApps.js", async () => {
  const { ref: vueRef } = await import("vue");
  return { usePinnedApps: () => ({ pinned: vueRef([]), open: () => {} }) };
});
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: new Proxy({ list: async () => ({ plugins: [], skills: [], managesHome: true }) }, { get: (api, name) => api[name] || (async () => ({})) }),
  openSignIn: () => {}
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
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
const { useConnectApps } = await import("../../src/components/mercbot/useConnectApps.js");
const { usePaletteRunner } = await import("../../src/components/mercbot/usePaletteRunner.js");
const { paletteCommands } = await import("../../src/components/mercbot/paletteEntries.js");

/** Anna's sidebar's HTML, full (280px) or the compact rail (72px). */
const sidebar = async (compact) => (await rendered(MercbotSidebar, {
  model: buildSidebarModel({ publicRooms: [], chats: [], sections: [], people: [], bots: [], me: "1" }), sections: [], me: "1",
  width: compact ? 72 : 280, displayName: "Anna Rossi", initials: "AR", compact
})).html;

/** The footer's entries, in order: the account button (a stand-in) and each button by its name. */
const footerOf = (html, footerClass) => {
  const footer = new RegExp(`<div class="${footerClass}">([\\s\\S]*)$`, "u").exec(html)?.[1] ?? "";
  return [...footer.matchAll(/data-stub="(MercbotAccountMenu)"|<button[^>]*aria-label="([^"]*)"/gu)].map(([, account, label]) => account || label);
};

describe("the sidebar's footer", () => {
  it("has the account button and one Connect accounts entry, and no Skills button, in the full sidebar", async () => {
    expect(footerOf(await sidebar(false), "mb-sidebar__bottom")).toEqual(["MercbotAccountMenu", "Connect accounts"]);
  });

  it("has the way back to the full sidebar, one Connect accounts entry and the account button, and no Skills button, in the rail", async () => {
    expect(footerOf(await sidebar(true), "mb-sidebar__rail-bottom")).toEqual(["Show the full sidebar", "Connect accounts", "MercbotAccountMenu"]);
  });
});

describe("the search palette's Skills", () => {
  it("opens the Connect accounts window on Your accounts and skills, at Private skills", async () => {
    const connect = useConnectApps({ reportFailure: () => {}, currentBot: ref(null) });
    // The shell's actions for the palette's commands, as MercbotShell.vue gives them: Skills is openSkills.
    const { runPaletteEntry } = usePaletteRunner({ actions: { skills: connect.openSkills }, reportFailure: () => {} });
    const skills = paletteCommands({ currentBot: null, settingsSections: [], theme: "system" }).find((command) => command.title === "Skills");
    await runPaletteEntry(skills);

    const { html } = await rendered(MercbotAppsModal, { modelValue: connect.appsOpen.value, startPage: connect.appsPage.value }, async (setup) => {
      await vi.waitFor(() => expect(setup.loaded).toBe(true));
    });
    expect([
      elements(html, /class="v-dialog"/u)[0]?.["aria-label"],
      textOf(/<h2 class="mb-apps-modal__title">([\s\S]*?)<\/h2>/u.exec(html)?.[1] ?? ""),
      textOf(/<h3[^>]*>(Private skills)<\/h3>/u.exec(html)?.[1] ?? "")
    ]).toEqual(["Your accounts and skills", "Your accounts and skills", "Private skills"]);
  });
});
