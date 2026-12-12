import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Open on a file in the file browser (D-47) opens it in the file viewer, for the place's bot and chat, where a folder
// opens in the browser itself. The viewer is a stand-in keeping what the browser gave it; the file routes are stand-ins.
const api = vi.hoisted(() => ({ viewers: [], lists: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }, { kind: "chat", chatId: "9", title: "Kitchen reno", private: true, direct: null, archived: false }] }),
    list: async (botId, folder, chat) => {
      api.lists.push([botId, folder, chat]);
      return { path: folder, entries: [FOLDER, FILE] };
    }
  }
}));
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", async () => {
  const { defineComponent } = await import("vue");
  // As an ES module, whose default the async component takes.
  return {
    __esModule: true,
    default: defineComponent({
      props: { botId: { type: String, default: null }, chatId: { type: String, default: null }, file: { type: Object, required: true } },
      setup(props) {
        api.viewers.push({ botId: props.botId, chatId: props.chatId, file: props.file });
        return () => null;
      }
    })
  };
});
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const KITCHEN = { id: "9", title: "Kitchen reno", kind: "private", bots: [{ botId: "4" }], people: [] };
const FOLDER = { path: "/files/chat/Plans", folder: true };
const FILE = { path: "/files/chat/budget.xlsx", size: 2048, modified: "2026-11-20T10:00:00Z" };

beforeEach(() => {
  api.viewers = [];
  api.lists = [];
});

/** The browser opened from the Kitchen reno chat, once its folder has come and `entry` was opened. */
async function opening(entry) {
  const { setup } = await rendered(FileBrowser, { chat: KITCHEN }, async (state) => {
    await vi.waitFor(() => expect(state.current).toBeTruthy());
    api.lists = [];
    state.open(entry);
  }, { clientWidth: 1280 });
  return setup;
}

describe("Open in the file browser", () => {
  it("opens a file in the viewer, for the chat's bot and the chat", async () => {
    const setup = await opening(FILE);
    expect([setup.viewing, api.viewers, api.lists]).toEqual([
      { path: "/files/chat/budget.xlsx", name: "budget.xlsx" },
      [{ botId: "4", chatId: "9", file: { path: "/files/chat/budget.xlsx", name: "budget.xlsx" } }],
      []
    ]);
  });

  it("opens a folder in the browser, with no viewer", async () => {
    const setup = await opening(FOLDER);
    expect([setup.viewing, api.viewers, api.lists]).toEqual([null, [], [["4", "/files/chat/Plans", "9"]]]);
  });
});
