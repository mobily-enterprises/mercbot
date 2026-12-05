import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Find in the file browser (D-47, data pass): the server lists a folder's newest 300 files and counts the older ones,
// so Find asks the server to search the whole folder once the person pauses typing, and finds an old file however big
// the folder is, in one request; a folder read whole is narrowed at once, with no request. The folder routes are
// stand-ins answering as the server does (fileStore.js listFolder): with `q`, the matches from the whole folder, newest
// 300 first.
const api = vi.hoisted(() => ({ files: [], asked: [] }));
vi.mock("vuetify", async (original) => ({ ...(await original()), useDisplay: () => ({ xs: { value: false } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report() {} }) }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async () => ({ places: [{ kind: "home" }] }),
    list: async (botId, folder, chat, q = "") => {
      api.asked.push(q);
      const matching = q ? api.files.filter((name) => name.toLowerCase().includes(q.toLowerCase())) : api.files;
      const newest = matching.toReversed();
      return { path: folder, entries: newest.slice(0, 300).map((name) => ({ path: `${folder}/${name}`, size: 1, modified: "2026-11-20T10:00:00Z" })), left: Math.max(0, newest.length - 300), partial: false };
    }
  }
}));
const { PLACE_SEARCH_PAUSE_MS } = await import("../../src/components/files/filePlaces.js");
const { default: FileBrowser } = await import("../../src/components/files/FileBrowser.vue");

/** `count` files, scan-0000.pdf the oldest. */
const scans = (count) => Array.from({ length: count }, (_, at) => `scan-${String(at).padStart(4, "0")}.pdf`);

beforeEach(() => {
  vi.useFakeTimers();
  api.asked = [];
});
afterEach(() => vi.useRealTimers());

/** The browser open at Home files on a folder of `files`, once its listing has come. */
async function opened(files) {
  api.files = files;
  const browser = bareMount(FileBrowser, {});
  for (let step = 0; step < 5 && !browser.setup.current; step += 1) await promiseSteps();
  expect(browser.setup.current.path).toBe("/files/shared");
  api.asked = [];
  return browser;
}
/** The letters typed one by one, with no pause, then the pause. */
async function find(browser, words) {
  for (let at = 1; at <= words.length; at += 1) {
    browser.setup.filter = words.slice(0, at);
    await nextTick();
  }
  await vi.advanceTimersByTimeAsync(PLACE_SEARCH_PAUSE_MS);
  await promiseSteps();
}

describe("Find in a folder the server listed only the newest 300 of", () => {
  it("finds a file older than those 300, asking the server once however many letters are typed", async () => {
    const browser = await opened(scans(1000));
    browser.setup.filter = "scan-0007";
    await nextTick();
    expect([browser.setup.shownEntries, browser.setup.filterEmpty], "nothing said before the server answers").toEqual([[], ""]);
    browser.setup.filter = "";
    await nextTick();
    await find(browser, "scan-0007");
    expect([api.asked, browser.setup.shownEntries.map((entry) => entry.path), browser.setup.filterEmpty])
      .toEqual([["scan-0007"], ["/files/shared/scan-0007.pdf"], ""]);
    browser.unmount();
  });

  it("asks the same one request in a folder of 1,000 files as in one of 400", async () => {
    const asked = [];
    for (const count of [400, 1000]) {
      const browser = await opened(scans(count));
      await find(browser, "scan-0001");
      asked.push([api.asked.length, browser.setup.shownEntries.map((entry) => entry.path)]);
      browser.unmount();
    }
    expect(asked).toEqual([[1, ["/files/shared/scan-0001.pdf"]], [1, ["/files/shared/scan-0001.pdf"]]]);
  });

  it("says nothing matches only once the whole folder was searched", async () => {
    const browser = await opened(scans(1000));
    await find(browser, "invoice");
    expect([api.asked, browser.setup.shownEntries, browser.setup.filterEmpty]).toEqual([["invoice"], [], "Nothing in this folder matches “invoice”."]);
    browser.unmount();
  });
});

describe("Find in a folder read whole", () => {
  it("narrows it at once, asking the server nothing", async () => {
    const browser = await opened(scans(40));
    await find(browser, "SCAN-003");
    expect([api.asked, browser.setup.shownEntries.map((entry) => entry.path)])
      .toEqual([[], Array.from({ length: 10 }, (_, at) => `/files/shared/scan-003${9 - at}.pdf`)]);
    browser.unmount();
  });
});
