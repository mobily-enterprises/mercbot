import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// A file browser whose chat had news (a bot's card passes the chat's lastActivityAt as `refreshKey`) reads the folder
// open again, so a file a bot just saved shows. The browser is mounted with its whole life inside a parent that changes
// the key; the folder route is a stand-in counting its reads.
const api = vi.hoisted(() => ({ lists: [] }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ xs: ref(false), width: ref(1280) }) };
});
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }, { kind: "bot", botId: "4", name: "Chef", color: "green", shape: "cloud", main: true }] }),
    list: async (botId, folder) => {
      api.lists.push([botId, folder]);
      return { path: folder, entries: [{ path: `${folder}/Recipes`, folder: true }] };
    }
  }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotDialogFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/apps/UploadCard.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

describe("a new refresh key", () => {
  it("reads the folder open again, once", async () => {
    const props = reactive({ botId: "4", refreshKey: "2026-12-01T10:00:00Z" });
    const browser = bareMountChild(FileBrowser, () => ({ ...props }));
    await vi.waitFor(() => expect(browser.state().current).toBeTruthy());
    browser.state().go(browser.state().place, "/files/bot/Recipes");
    await vi.waitFor(() => expect(browser.state().current?.path).toBe("/files/bot/Recipes"));
    api.lists.length = 0;
    props.refreshKey = "2026-12-01T10:05:00Z";
    await promiseSteps();
    expect(api.lists).toEqual([["4", "/files/bot/Recipes"]]);
    browser.unmount();
  });

  it("keeps the letters typed in Find, as the folder open is still the one they narrow", async () => {
    const props = reactive({ botId: "4", refreshKey: "2026-12-01T10:00:00Z" });
    const browser = bareMountChild(FileBrowser, () => ({ ...props }));
    await vi.waitFor(() => expect(browser.state().current).toBeTruthy());
    browser.state().filter = "Reci";
    props.refreshKey = "2026-12-01T10:05:00Z";
    await promiseSteps();
    expect([browser.state().filter, browser.state().current?.path]).toEqual(["Reci", "/files/bot"]);
    browser.unmount();
  });
});

describe("another folder opened", () => {
  it("starts Find again unfiltered", async () => {
    const props = reactive({ botId: "4", refreshKey: "2026-12-01T10:00:00Z" });
    const browser = bareMountChild(FileBrowser, () => ({ ...props }));
    await vi.waitFor(() => expect(browser.state().current).toBeTruthy());
    browser.state().filter = "Reci";
    browser.state().go(browser.state().place, "/files/bot/Recipes");
    await promiseSteps();
    expect(browser.state().filter).toBe("");
    browser.unmount();
  });
});
