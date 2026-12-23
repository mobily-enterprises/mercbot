import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";

// A file's or a folder's ⋮ in the file browser (D-47), as a screen reader and the keyboard meet it (docs/ui-style.md,
// "Menus"): its button says it opens a menu, the menu is named by it ("More for budget.xlsx") and holds menu items, and
// the keys are a menu's. Vuetify's menus are drawn in place, open; the file routes are stand-ins listing a folder and a
// file at Home files.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home", label: "Home files" }] }),
    list: async (botId, folder) => ({ path: folder, entries: [{ path: `${folder}/Receipts`, folder: true }, { path: `${folder}/budget.xlsx`, size: 2048, modified: "2026-11-20T10:00:00Z" }] })
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

/** The browser at Home files once its folder has come: its HTML and what it drew. */
const browser = () => renderedWithPresses(FileBrowser, {}, {
  drive: async (setup) => {
    await nextTurn();
    expect(setup.current).toBeTruthy();
  },
  clientWidth: 1280
});

describe("a file's ⋮ in the file browser", () => {
  it("opens a menu named by its button of the folder's and the file's actions, each a menu item", async () => {
    const actions = ["Open", "Rename", "Copy to…", "Move to…", "Delete"];
    expect(menusIn((await browser()).html)).toEqual([
      { name: "More for Receipts", opener: ["menu", "false"], items: actions.map((words) => ["menuitem", words]) },
      { name: "More for budget.xlsx", opener: ["menu", "false"], items: ["Open", "Download", ...actions.slice(1)].map((words) => ["menuitem", words]) }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await browser()).drawn, 6, 1)).toEqual(menuKeys(6));
  });
});
