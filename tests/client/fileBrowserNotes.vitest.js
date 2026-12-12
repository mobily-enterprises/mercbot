import { beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";

// What the file browser says of a folder the server listed only in part (D-47, data pass): the newest 300 of more than
// 5,000, or the newest 300 with how many older ones aren't shown; while Find's search of the whole folder is on its way,
// that it's looking; what that search found in part; and when it failed, that nothing among the newest matches. The
// search itself, its pause and its latest answer, is fileBrowserFind.vitest.js's; here the browser is drawn as the
// listing and the search's answer (`searched`, as that watcher sets it) leave it. The folder route is a stand-in.
const api = vi.hoisted(() => ({ listing: null }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder) => ({ path: folder, ...api.listing })
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

const scan = (name) => ({ path: `/files/shared/${name}`, size: 1, modified: "2026-11-20T10:00:00Z" });
const NEWEST = [scan("scan-0999.pdf"), scan("scan-0998.pdf")];

beforeEach(() => {
  api.listing = { entries: NEWEST, left: 0, partial: false };
});

/** The browser's notes (`.mb-files__empty`) at Home files once its folder has come and `drive(setup)` has run. */
async function notes(drive = () => {}) {
  const { html } = await rendered(FileBrowser, {}, async (setup) => {
    await vi.waitFor(() => expect(setup.current).toBeTruthy());
    await drive(setup);
  }, { clientWidth: 1280 });
  return wordsIn(html, /class="mb-files__empty"/u);
}

describe("a folder listed in part", () => {
  it("says a folder of more than 5,000 files shows the newest 300 of the first 5,000 found", async () => {
    api.listing = { entries: NEWEST, left: 0, partial: true };
    expect(await notes()).toEqual(["This folder has more than 5,000 files; the newest 300 of the first 5,000 found are shown."]);
  });

  it("says how many older files aren't shown, and that Find searches them all", async () => {
    api.listing = { entries: NEWEST, left: 700, partial: false };
    expect(await notes()).toEqual(["The newest 300 are shown; 700 older ones aren't. Find searches them all."]);
  });

  it("says nothing of older files in a folder read whole", async () => {
    expect(await notes()).toEqual([]);
  });
});

describe("Find in a folder listed in part", () => {
  beforeEach(() => {
    api.listing = { entries: NEWEST, left: 700, partial: false };
  });

  it("says it's looking in the whole folder while the search is on its way", async () => {
    expect(await notes((setup) => { setup.filter = "invoice"; })).toEqual(["Looking in the whole folder…"]);
  });

  it("says the newest 300 of more than 5,000 matches are shown", async () => {
    const found = await notes((setup) => {
      setup.filter = "scan";
      setup.searched = { words: "scan", listing: { path: "/files/shared", entries: NEWEST, left: 0, partial: true } };
    });
    expect(found).toEqual(["More than 5,000 match; the newest 300 of the first 5,000 found are shown."]);
  });

  it("says how many older matches aren't shown", async () => {
    const found = await notes((setup) => {
      setup.filter = "scan";
      setup.searched = { words: "scan", listing: { path: "/files/shared", entries: NEWEST, left: 40, partial: false } };
    });
    expect(found).toEqual(["The newest 300 that match are shown; 40 older ones aren't."]);
  });

  it("says the whole folder couldn't be searched, and that nothing among its newest 300 matches", async () => {
    const found = await notes((setup) => {
      setup.filter = " invoice ";
      setup.searched = { words: "invoice", failed: Object.assign(new Error("Network request failed."), { status: 0 }) };
    });
    expect(found).toEqual(["The whole folder couldn't be searched just now; nothing among its newest 300 matches “invoice”."]);
  });
});
