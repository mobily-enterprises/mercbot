import { afterEach, describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";

// The help centre's search reads every help page the first time something is typed. When a page can't be read (the
// connection dropped, or a new release replaced the files), the search says so instead of showing no results, and
// what's typed next reads the pages again. One help page's file is a stand-in that fails to load; the router is a
// stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
vi.mock("../../help/security.md?raw", () => {
  throw new Error("Failed to fetch dynamically imported module");
});
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

afterEach(() => vi.unstubAllGlobals());

describe("the help centre's search, when the pages can't be read", () => {
  it("says the help pages couldn't load, rather than finding nothing", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.searchFailed).toBe(true));
    expect([page.setup.everything, page.setup.results]).toEqual([null, []]);
    page.unmount();
  });
});

describe("a help page whose text can't be read", () => {
  it("says the page couldn't load, with Try again, rather than an empty page under its title", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    route.params = { slug: "security" };
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.pageFailed).toBe(true));
    expect([page.setup.raw, typeof page.setup.readPage]).toEqual(["", "function"]);
    page.unmount();
    route.params = { slug: "files" };
  });
});
