import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rendered, wordsIn } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// A file's row in the file browser (D-47) gives its size and when it last changed: the time for today, the day and month
// for earlier this year, and the year too for another year; a folder's row gives neither. Today is the test's clock's
// (1 Dec 2026, noon), the viewer en-US in UTC (viewerDefaults.js). The folder route is a stand-in.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder) => ({ path: folder, entries: [
      { path: `${folder}/Receipts`, folder: true },
      { path: `${folder}/today.md`, size: 2048, modified: "2026-12-01T09:30:00Z" },
      { path: `${folder}/spring.pdf`, size: 300, modified: "2026-03-14T10:00:00Z" },
      { path: `${folder}/holiday.jpg`, size: 1572864, modified: "2025-07-04T10:00:00Z" }
    ] })
  }
}));
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
});
afterEach(() => vi.useRealTimers());

describe("a file's row", () => {
  it("gives its size, with the time for today, the day for this year and the year for another", async () => {
    const { html } = await rendered(FileBrowser, {}, async (setup) => {
      await nextTurn();
      expect(setup.current).toBeTruthy();
    }, { clientWidth: 1280 });
    expect(wordsIn(html, /class="mb-files__meta"/u)).toEqual(["2 KB · 9:30 AM", "300 B · Mar 14", "1.5 MB · Jul 4, 2025"]);
  });
});
