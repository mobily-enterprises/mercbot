import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { rendered, wordsIn } from "./ssrRendered.js";

// The home's Files page (D-47, D-80) says, above the file browser, what Mercbot last saw of the home's storage: a move of
// its files to other storage under way first, then its Google Drive's problems, each an alert; a storage read that
// failed says nothing. The page is mounted with its whole life for its read (it starts as the page mounts), then drawn
// with what that read left; the storage route is a stand-in, the file browser a stand-in drawing nothing.
const api = vi.hoisted(() => ({ get: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({ ...(await original()), storageApi: { get: () => api.get() } }));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/files/FileBrowser.vue", () => none);
vi.mock("@jskit-ai/shell-web/client/components/ShellPageTitle", () => none);
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => none);
const { default: HomeFiles } = await import("../../src/components/files/HomeFiles.vue");

/** The words of each alert the Files page draws once its storage read has answered as `get` does. */
async function shown(get) {
  let answered = null;
  api.get = () => {
    answered = get();
    return answered;
  };
  const page = bareMount(HomeFiles);
  expect(answered, "read as the page mounts").not.toBe(null);
  await answered.catch(() => {});
  await promiseSteps();
  const notices = page.setup.notices;
  page.unmount();
  const { html } = await rendered(HomeFiles, {}, (setup) => {
    setup.notices = notices;
  });
  return wordsIn(html, /class="v-alert[^"]*v-alert--variant-tonal/u);
}

describe("the Files page's notices", () => {
  it("shows a move under way, then the Drive's folder in the bin, each an alert", async () => {
    const storage = {
      kind: "drive", account: "pat@example.com", folder: "Mercbot – Home", signedIn: true, gone: false, folderState: "bin", space: null,
      move: { status: "running", stage: "copying", to: { kind: "mercbot", label: "Mercbot" } }
    };
    expect(await shown(async () => storage)).toEqual([
      "Moving this home's files to Mercbot: they're read-only until that's done, usually in a few minutes.",
      "Mercbot's folder “Mercbot – Home” is in the bin of pat@example.com's Google Drive, and what the bots save goes to the bin with it. Google deletes what's in the bin after 30 days. Take the folder out of the bin in Google Drive, or an owner or admin can choose again in Settings → File storage."
    ]);
  });

  it("shows no alert when the storage couldn't be read", async () => {
    expect(await shown(async () => {
      throw Object.assign(new Error("Network request failed."), { status: 0 });
    })).toEqual([]);
  });
});
