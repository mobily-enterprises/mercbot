import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// Rename and New folder's names in the file browser (D-47): a name that is empty or has a slash is refused in the
// dialog and nothing is sent; a rename goes to the name typed in the same folder; a name the server turned down is said
// beside its field with the dialog kept open, and a rename whose connection dropped is said in Mercbot's words. The file
// routes are stand-ins answering as `api` says.
const api = vi.hoisted(() => ({ move: null, sent: [], reported: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => api.reported.push(entry.message) }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder) => ({ path: folder, entries: [FILE] }),
    move: async (botId, from, to) => {
      api.sent.push(["move", from, to]);
      return api.move(to);
    },
    makeFolder: async (botId, path) => {
      api.sent.push(["makeFolder", path]);
      return { path };
    }
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const FILE = { path: "/files/shared/Plans/budget.xlsx", size: 2048, modified: "2026-11-20T10:00:00Z" };

beforeEach(() => {
  api.move = async (to) => ({ path: to });
  api.sent = [];
  api.reported = [];
});

/** The dialog's open state, name and error once `name` was typed in the `mode` dialog ("rename" on FILE, or "folder") and saved. */
async function saved(mode, name) {
  let dialog = null;
  await rendered(FileBrowser, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.current).toBeTruthy());
    setup.startDialog(mode, mode === "rename" ? FILE : null);
    setup.dialog.name = name;
    await setup.saveDialog();
    dialog = { open: setup.dialog.open, name: setup.dialog.name, error: setup.dialog.error };
  }, { clientWidth: 1280 });
  return dialog;
}

describe("a name the dialog refuses", () => {
  it("refuses a new name with a slash, saying so, and renames nothing", async () => {
    expect([await saved("rename", "a/b"), api.sent]).toEqual([{ open: true, name: "a/b", error: "Give it a name without slashes." }, []]);
  });

  it("refuses an empty new name, saying so, and renames nothing", async () => {
    expect([await saved("rename", "   "), api.sent]).toEqual([{ open: true, name: "   ", error: "Give it a name without slashes." }, []]);
  });

  it("refuses a new folder's name with a slash, saying so, and makes nothing", async () => {
    expect([await saved("folder", "2026/receipts"), api.sent]).toEqual([{ open: true, name: "2026/receipts", error: "Give it a name without slashes." }, []]);
  });
});

describe("a rename", () => {
  it("moves the file to the name typed in its own folder, and closes the dialog", async () => {
    expect([await saved("rename", "  budget 2027.xlsx "), api.sent, api.reported])
      .toEqual([{ open: false, name: "  budget 2027.xlsx ", error: "" }, [["move", FILE.path, "/files/shared/Plans/budget 2027.xlsx"]], []]);
  });

  it("says why the server turned the name down beside its field, keeping the dialog open", async () => {
    api.move = async () => {
      throw Object.assign(new Error("That name is taken."), { status: 409, code: "files_name_taken" });
    };
    expect([await saved("rename", "notes.md"), api.reported]).toEqual([{ open: true, name: "notes.md", error: "That name is taken." }, []]);
  });

  it("says That couldn't be renamed. when the connection dropped, keeping the dialog open", async () => {
    api.move = async () => {
      throw Object.assign(new Error("Network request failed."), { status: 0 });
    };
    expect([await saved("rename", "notes.md"), api.reported]).toEqual([{ open: true, name: "notes.md", error: "" }, ["That couldn't be renamed. Couldn't reach Mercbot. Check your connection and try again."]]);
  });
});
