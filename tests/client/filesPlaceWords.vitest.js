import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import { routes } from "vue-router/auto-routes";
import { homeShortcuts } from "../../src/components/mercbot/phoneShortcuts.js";
import { SETTINGS_SECTIONS } from "../../src/components/mercbot/settingsSections.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { nextTurn } from "./settle.js";
import { rendered, textOf } from "./ssrRendered.js";

// Files are named one way (one name for each thing): the home's files page is "Home files", as its sidebar row is, and
// so are the phone app's and the installed app's shortcuts to it; Settings' section for where the files are kept is
// "File storage"; and a bot's empty Library names what it really lists (useBotLibrary.js: pages, views and files, a
// chart or a picture among them). The card's reads are stand-ins; its parts with screens of their own render nothing.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: () => new Promise(() => {}), library: async () => ({ items: [] }) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { routinesOf: async () => ({ routines: [] }), routinesIn: async () => ({ routines: [] }) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { watches: async () => ({ watches: [] }) } }));
vi.mock("../../src/components/apps/MercbotViewViewer.vue", () => none);
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotArchive.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotBotMain.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChangeTemplateDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotChatComputers.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotContextMenu.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotGithubReposSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotKnowledgeSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotNotesSection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);

const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };

describe("the home's files", () => {
  // The app bar shows the nearest title a page's routes declare (JSKIT's meta.jskit.title).
  it("are titled Home files on their page, as the sidebar row names them", () => {
    const { matched } = createRouter({ history: createMemoryHistory(), routes }).resolve("/w/rossi/files");
    expect(matched.map((route) => route.meta?.jskit?.title).filter(Boolean).at(-1)).toBe("Home files");
  });

  it("are Home files in the phone app's shortcuts", () => {
    expect(homeShortcuts("rossi").find((shortcut) => shortcut.path === "/w/rossi/files").title).toBe("Home files");
  });

  it("are Home files in the installed app's shortcuts", async () => {
    const manifest = JSON.parse(await readFile(new URL("../../src/public/manifest.webmanifest", import.meta.url), "utf8"));
    expect(manifest.shortcuts.find((shortcut) => shortcut.url === "/?go=files").name).toBe("Home files");
  });
});

describe("Settings' section for where the files are kept", () => {
  it("is File storage", () => {
    expect(SETTINGS_SECTIONS.find((section) => section.value === "files").title).toBe("File storage");
  });
});

describe("a bot's empty Library", () => {
  it("says it keeps the pages, views and files the bot makes", async () => {
    shellPreferences.detailsTab = "library";
    try {
      const { html } = await rendered(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF], onFailure: () => {} }, nextTurn);
      expect(textOf(/<p class="mb-card__empty"[^>]*>[\s\S]*?<\/p>/u.exec(html)?.[0] || "")).toBe(
        "Anything Chef makes in the chats you can open, like pages, views and files, will be kept here."
      );
    } finally {
      shellPreferences.detailsTab = "details";
    }
  });
});
