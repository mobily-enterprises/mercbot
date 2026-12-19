import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// Delete in the file browser (D-47): it asks first, naming what goes and saying what it means for a file (gone for good,
// for everyone who can see the folder) and for a folder (only an empty one can be); a delete the server refused is said
// in its words, and one whose connection dropped in Mercbot's. The dialogs are shown in place, as they are once open;
// the file routes are stand-ins answering as `api` says.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const api = vi.hoisted(() => ({ remove: null, removed: [], reported: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => api.reported.push(entry.message) }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder) => ({ path: folder, entries: [FOLDER, FILE] }),
    remove: async (botId, path) => {
      api.removed.push(path);
      return api.remove(path);
    }
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const FOLDER = { path: "/files/shared/Receipts", folder: true };
const FILE = { path: "/files/shared/budget.xlsx", size: 2048, modified: "2026-11-20T10:00:00Z" };

beforeEach(() => {
  api.remove = async () => ({});
  api.removed = [];
  api.reported = [];
});

/** The browser's HTML at Home files once `work(setup)` has done what the person would. */
async function browser(work) {
  const { html } = await rendered(FileBrowser, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.current).toBeTruthy());
    await work(setup);
  }, { clientWidth: 1280 });
  return html;
}
/** The words of the Delete question (a MercbotConfirmDialog, whose frame is `.mb-confirm`) whose title begins "Delete". */
const question = (html) => wordsIn(html, /class="mb-confirm /u).filter((words) => words.startsWith("Delete "));

describe("Delete's question", () => {
  it("names the file and says it's gone for good, for everyone who can see the folder", async () => {
    const html = await browser((setup) => setup.askDelete(FILE));
    expect(question(html)).toEqual(["Delete budget.xlsx? It's gone for good, for everyone who can see this folder. Cancel Delete"]);
  });

  it("names the folder and says only an empty folder can be deleted", async () => {
    const html = await browser((setup) => setup.askDelete(FOLDER));
    expect(question(html)).toEqual(["Delete Receipts? Only an empty folder can be deleted. Cancel Delete"]);
  });
});

describe("a delete that didn't go through", () => {
  it("says the server's own words when it refused", async () => {
    api.remove = async () => {
      throw Object.assign(new Error("Only an empty folder can be deleted. Receipts has 3 files in it."), { status: 409, code: "files_folder_not_empty" });
    };
    await browser(async (setup) => {
      setup.askDelete(FOLDER);
      await setup.confirmDelete();
    });
    expect([api.removed, api.reported]).toEqual([["/files/shared/Receipts"], ["Only an empty folder can be deleted. Receipts has 3 files in it."]]);
  });

  it("says That couldn't be deleted. when the connection dropped, never the transport's words", async () => {
    api.remove = async () => {
      throw Object.assign(new Error("Network request failed."), { status: 0 });
    };
    await browser(async (setup) => {
      setup.askDelete(FILE);
      await setup.confirmDelete();
    });
    expect([api.removed, api.reported]).toEqual([["/files/shared/budget.xlsx"], ["That couldn't be deleted. Couldn't reach Mercbot. Check your connection and try again."]]);
  });
});
