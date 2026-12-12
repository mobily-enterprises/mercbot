import { nextTick, reactive } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// The home's Files page has an address: the place and folder open are in it (?place=<key>&folder=<path>), so a reload,
// Back or a shared link comes back to them, and a folder opened names itself in place. The file browser on a bot's card
// or in a chat's details keeps the address as it is. The route, router and file routes are stand-ins.
const page = vi.hoisted(() => ({ route: null, replaced: [], listed: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => page.route,
  useRouter: () => ({ replace: (to) => { page.replaced.push(to.query); page.route.query = to.query; } })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: () => {} }) }));
vi.mock("vuetify", () => ({ useDisplay: () => ({ xs: { value: false } }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    // Older chats than the newest it lists come only when the address names one (`chat`), as the server answers.
    places: async (...asked) => ({
      places: [{ kind: "home" }, { kind: "bot", botId: "7", name: "Chef" }, ...(asked[1] === "40" ? [{ kind: "chat", chatId: "40", title: "Garden" }] : [])],
      more: true
    }),
    list: async (botId, folder) => {
      page.listed.push([botId, folder]);
      return { path: folder, entries: [] };
    }
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

beforeEach(() => {
  page.replaced = [];
  page.listed = [];
});

describe("the Files page's address", () => {
  it("opens the place and folder it names", async () => {
    page.route = reactive({ query: { place: "bot:7", folder: "/files/bot/Recipes" } });
    const browser = bareMount(FileBrowser, { addressed: true });
    await vi.waitFor(() => expect(browser.setup.at?.folder).toBe("/files/bot/Recipes"));
    expect(browser.setup.place.key).toBe("bot:7");
    expect(page.listed.at(-1)).toEqual(["7", "/files/bot/Recipes"]);
    browser.unmount();
  });

  it("opens an older chat it names, past the newest the places list, rather than Home files", async () => {
    page.route = reactive({ query: { place: "chat:40", folder: "/files/chat/Seeds" } });
    const browser = bareMount(FileBrowser, { addressed: true });
    await vi.waitFor(() => expect(browser.setup.at?.folder).toBe("/files/chat/Seeds"));
    expect([browser.setup.place.key, browser.setup.place.label]).toEqual(["chat:40", "Garden"]);
    expect(page.listed.at(-1)).toEqual([null, "/files/chat/Seeds"]);
    expect(page.route.query).toEqual({ place: "chat:40", folder: "/files/chat/Seeds" });
    browser.unmount();
  });

  it("names the place and folder opened, in place", async () => {
    page.route = reactive({ query: {} });
    const browser = bareMount(FileBrowser, { addressed: true });
    await vi.waitFor(() => expect(browser.setup.place?.key).toBe("home"));
    await nextTurn();
    browser.setup.openPlace("bot:7");
    await nextTick();
    browser.setup.go(browser.setup.place, "/files/bot/Recipes");
    await nextTick();
    expect(page.route.query).toEqual({ place: "bot:7", folder: "/files/bot/Recipes" });
    browser.unmount();
  });

  it("leaves the address alone on a bot's card", async () => {
    page.route = reactive({ query: { chat: "4" } });
    const browser = bareMount(FileBrowser, { botId: "7" });
    await vi.waitFor(() => expect(browser.setup.place?.key).toBe("bot:7"));
    await nextTurn();
    expect([page.replaced, page.route.query]).toEqual([[], { chat: "4" }]);
    browser.unmount();
  });
});
