import { describe, expect, it, vi } from "vitest";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// A bot's Library on its card (MercbotMemberCard.vue) is a list for each day, and one for what's pinned, named as the
// day's heading reads, with a list item for each thing in it, so a screen reader says which day a thing was made and how
// many there are. The Library's route is a stand-in; the parts with screens of their own render nothing.
const library = vi.hoisted(() => ({ items: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { instructions: () => new Promise(() => {}), library: async () => ({ items: library.items }) }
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
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotRoomsMemorySection.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);
const { default: MercbotMemberCard } = await import("../../src/components/mercbot/MercbotMemberCard.vue");

const CHEF = { id: "7", name: "Chef", canArchive: true, madeBy: "2" };

/** Each list on the Library's tab, in order: its name and the things its list items open. */
function listsIn(html) {
  return [...html.matchAll(/<div role="list" aria-label="([^"]*)">/gu)].map((opening) => {
    const start = opening.index + opening[0].length;
    const tags = /<(\/?)div\b[^>]*>/gu;
    tags.lastIndex = start;
    let depth = 1;
    let end = html.length;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
      depth += tag[1] ? -1 : 1;
      if (!depth) {
        end = tag.index;
        break;
      }
    }
    const items = [...html.slice(start, end).matchAll(/<div[^>]*\srole="listitem"[^>]*>\s*<button[^>]*aria-label="Open ([^"]*)"/gu)].map(([, name]) => name);
    return [opening[1], items];
  });
}

describe("a bot's Library on its card", () => {
  it("lists what's pinned, then each day's things, each list named as its day reads", async () => {
    // Made on Tuesday 4 March 2025 (en-US, UTC in every run): long before any run's today or yesterday.
    const made = "2025-03-04T10:00:00.000Z";
    library.items = [
      { kind: "file", name: "menu.pdf", path: "/files/bot/menu.pdf", size: 2048, createdAt: made, pinned: false },
      { kind: "file", name: "notes.txt", path: "/files/bot/notes.txt", size: 10, createdAt: made, pinned: false },
      { kind: "file", name: "recipes.txt", path: "/files/bot/recipes.txt", size: 10, createdAt: made, pinned: true }
    ];
    shellPreferences.detailsTab = "library";
    try {
      const { html } = await rendered(MercbotMemberCard, { member: { kind: "bot", bot: CHEF }, me: "2", allBots: [CHEF] }, nextTurn);
      expect(listsIn(html)).toEqual([["Pinned", ["recipes.txt"]], ["Tue, Mar 4", ["menu.pdf", "notes.txt"]]]);
    } finally {
      shellPreferences.detailsTab = "details";
    }
  });
});
