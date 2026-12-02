import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A home whose files are in Google Drive that needs signing in again (D-80): the file browser reads who can sign it in
// again each time a folder's read says so. What it shows is the answer to the latest of those reads: an older one,
// answering late, never shows. The storage and file routes are stand-ins answering when the test says.
const reads = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }) }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  return { useDisplay: () => ({ xs: ref(false) }) };
});
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: { places: async () => ({ places: [] }), list: async () => ({ entries: [] }) },
  storageApi: { get: () => new Promise((resolve) => reads.push(resolve)) }
}));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", () => none);
vi.mock("../../src/components/apps/UploadCard.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};
const signInAgain = () => Object.assign(new Error("Sign in to Google Drive again."), { code: "files_storage_sign_in_again" });

describe("the file browser's Sign in again", () => {
  it("shows the latest read's answer, when an older read answers after it", async () => {
    reads.length = 0;
    const browser = bareMount(FileBrowser, {});
    await settle();
    browser.setup.failure = signInAgain();
    await settle();
    browser.setup.failure = signInAgain();
    await settle();
    expect(reads).toHaveLength(2);
    reads[1]({ canSignIn: false });
    await settle();
    reads[0]({ canSignIn: true });
    await settle();
    expect(browser.setup.signIn).toBe("ask");
    browser.unmount();
  });

  it("shows nothing once a folder reads again, when the read before answers after it", async () => {
    reads.length = 0;
    const browser = bareMount(FileBrowser, {});
    await settle();
    browser.setup.failure = signInAgain();
    await settle();
    browser.setup.failure = null;
    await settle();
    reads[0]({ canSignIn: true });
    await settle();
    expect(browser.setup.signIn).toBe("");
    browser.unmount();
  });
});
