import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";

// The help centre's search that finds nothing says so, naming what was typed, and offers a way on: the questions and
// answers and the page for common problems, each opened as a result is (Down, Enter). The router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const pushed = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push: (to) => pushed.push(to) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

describe("a help search that finds nothing", () => {
  // The help centre searched for words no page has, once every page has been read for the search (they're imported).
  async function searched() {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    pushed.length = 0;
    const page = bareMount(HelpCentre);
    page.setup.query = "zqxjv";
    await vi.waitFor(() => expect(page.setup.everything).not.toBeNull());
    return page;
  }

  it("says nothing matches what was typed", async () => {
    const page = await searched();
    expect(page.setup.nothingFound).toBe("Nothing matches “zqxjv”. These pages may help:");
    page.unmount();
  });

  it("offers the questions and answers and the page for common problems", async () => {
    const page = await searched();
    expect(page.setup.offered.map((entry) => [entry.slug, entry.title])).toEqual([
      ["faq", "General questions and answers"],
      ["troubleshooting", "Fixing common problems"]
    ]);
    page.unmount();
  });

  it("opens an offered page as a result is opened, with Down and Enter", async () => {
    const page = await searched();
    page.setup.searchKey({ key: "ArrowDown", preventDefault: () => {} });
    page.setup.searchKey({ key: "Enter", preventDefault: () => {} });
    expect(pushed).toEqual(["/help/troubleshooting"]);
    page.unmount();
  });
});

// The search palette's way on when nothing in Mercbot matched: the help centre opened searched for the same words
// (?q=), its results already showing.
describe("the help centre opened with a search", () => {
  it("searches for the words its address carries", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    route.query = { q: "vault" };
    try {
      const page = bareMount(HelpCentre);
      expect(page.setup.query).toBe("vault");
      await vi.waitFor(() => expect(page.setup.everything).not.toBeNull());
      expect(page.setup.results[0].slug).toBe("vault");
      page.unmount();
    } finally {
      route.query = {};
    }
  });
});
