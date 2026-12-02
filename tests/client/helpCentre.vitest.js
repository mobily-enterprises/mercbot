import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";

// The help centre (/help): its search's results are reached from the keyboard as well as the mouse, and Copy for AI
// says when the browser refused the copy. The pages are Mercbot's own help/ files; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const pushed = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push: (to) => pushed.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

const key = (name) => ({ key: name, preventDefault: vi.fn() });

/** The help centre, once its page's text has come. */
async function opened() {
  vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
  vi.stubGlobal("document", { title: "", getElementById: () => null });
  const page = bareMount(HelpCentre);
  await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
  return page;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the help centre's search", () => {
  it("moves through the results with the arrow keys, and Enter opens the one chosen", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.length).toBeGreaterThan(2));
    const [first, second] = page.setup.results;
    expect(page.setup.active).toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    expect(page.setup.active).toBe(1);
    page.setup.searchKey(key("ArrowUp"));
    page.setup.searchKey(key("ArrowUp"));
    expect(page.setup.active, "Up from the first stays on it").toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    pushed.length = 0;
    page.setup.searchKey(key("Enter"));
    expect(pushed).toEqual([`/help/${second.slug}`]);
    expect(first.slug).not.toBe(second.slug);
    expect(page.setup.query).toBe("");
    page.unmount();
  });

  it("clears the search on Escape, which closes its results", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.length).toBeGreaterThan(0));
    page.setup.searchKey(key("Escape"));
    expect([page.setup.query, page.setup.results]).toEqual(["", []]);
    page.unmount();
  });
});

describe("Copy for AI", () => {
  it("says it couldn't copy when the browser refuses, rather than nothing", async () => {
    const page = await opened();
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("Document is not focused."); } } });
    await page.setup.copyForAi();
    expect(page.setup.copied).toBe("failed");
    page.unmount();
  });
});
