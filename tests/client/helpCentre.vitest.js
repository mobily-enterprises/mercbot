import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { buttonNamed, rendered } from "./ssrRendered.js";

// The help centre (/help): its search's results are reached from the keyboard as well as the mouse, and Copy for AI
// says when the browser refused the copy. The pages are Mercbot's own help/ files; the router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
const pushed = vi.hoisted(() => []);
vi.mock("vue-router", async () => {
  const { RouterLinkAnchor } = await import("./routerLinkAnchor.js");
  return {
    useRoute: () => route,
    useRouter: () => ({ push: (to) => pushed.push(to) }),
    RouterLink: RouterLinkAnchor
  };
});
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
  vi.useRealTimers();
});

/** The help pages a search for "files" finds, best first. */
const FOUND_FOR_FILES = ["files", "troubleshooting", "settings", "messaging", "computer-and-apps", "homes", "own-copy", "apps-data"];

describe("the help centre's search", () => {
  it("moves through the results with the arrow keys, and Enter opens the one chosen", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.map((entry) => entry.slug)).toEqual(FOUND_FOR_FILES));
    expect(page.setup.active).toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    expect(page.setup.active).toBe(1);
    page.setup.searchKey(key("ArrowUp"));
    page.setup.searchKey(key("ArrowUp"));
    expect(page.setup.active, "Up from the first stays on it").toBe(0);
    page.setup.searchKey(key("ArrowDown"));
    pushed.length = 0;
    page.setup.searchKey(key("Enter"));
    expect(pushed).toEqual(["/help/troubleshooting"]);
    expect(page.setup.query).toBe("");
    page.unmount();
  });

  it("clears the search on Escape, which closes its results", async () => {
    const page = await opened();
    page.setup.query = "files";
    await vi.waitFor(() => expect(page.setup.results.map((entry) => entry.slug)).toEqual(FOUND_FOR_FILES));
    page.setup.searchKey(key("Escape"));
    expect([page.setup.query, page.setup.results]).toEqual(["", []]);
    page.unmount();
  });
});

describe("Copy for AI", () => {
  /** The help centre's HTML once its page's text has come and Copy for AI was pressed, the browser refusing, after `then`. */
  async function refusedCopy(then = () => {}) {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    vi.stubGlobal("navigator", { clipboard: { writeText: async () => { throw new Error("Document is not focused."); } } });
    const { html } = await rendered(HelpCentre, {}, async (setup) => {
      await vi.waitFor(() => expect(setup.raw).not.toBe(""));
      vi.useFakeTimers();
      await setup.copyForAi();
      await then();
    });
    return html;
  }

  it("says Couldn't copy on its button when the browser refuses, rather than nothing", async () => {
    const html = await refusedCopy();
    expect([buttonNamed(html, "Couldn't copy") !== null, buttonNamed(html, "Copy for AI")]).toEqual([true, null]);
  });

  it("keeps saying Couldn't copy until 2 seconds have passed", async () => {
    const html = await refusedCopy(() => vi.advanceTimersByTime(1999));
    expect(buttonNamed(html, "Couldn't copy") !== null).toBe(true);
  });

  it("offers Copy for AI again 2 seconds after it couldn't copy", async () => {
    const html = await refusedCopy(() => vi.advanceTimersByTime(2000));
    expect([buttonNamed(html, "Copy for AI") !== null, buttonNamed(html, "Couldn't copy")]).toEqual([true, null]);
  });
});

// What a page shows (docs/ui-style.md, section 6, rich text; UI pass): its outline names each heading as the page draws
// it, code without Markdown's backticks and quotes curled as in the text; code in the text marked to break after its own
// punctuation (an underscore, a dot, a slash). How the page lays them out (code broken only there, a quote's rule, the
// phone's bar, the search's results under the field) is the browser's, in tests/e2e/help.spec.ts.
describe("a help page", () => {
  it("names its headings in the outline as the page draws them", async () => {
    route.params.slug = "own-copy";
    const page = await opened();
    const texts = page.setup.outline.map((item) => item.text);
    expect(texts).toContain("The mercbot command");
    expect(texts).toContain("What it’s made of");
    expect(texts.filter((text) => /[`'"]/u.test(text))).toEqual([]);
    expect(page.setup.outline.find((item) => item.text === "The mercbot command").id).toBe("the-mercbot-command");
    page.unmount();
    route.params.slug = "files";
  });

  it("breaks its code after an underscore, a dot or a slash, never inside a word", async () => {
    route.params.slug = "own-copy";
    const page = await opened();
    expect(page.setup.html).toContain("<code>APP_<wbr>PUBLIC_<wbr>URL</code>");
    page.unmount();
    route.params.slug = "files";
  });

  // Quality pass: the page opened shows its own text's shape until its text comes, never the last page's under its title.
  it("shows the page opened as being read, not the last page's text, until its own text comes", async () => {
    const page = await opened();
    const lastText = page.setup.raw;
    route.params.slug = "faq";
    await nextTick();
    const whileRead = [page.setup.reading, page.setup.raw === lastText, page.setup.outline.length];
    await vi.waitFor(() => expect(page.setup.reading).toBe(false));
    expect([whileRead, page.setup.raw.startsWith("# "), page.setup.raw === lastText]).toEqual([[true, false, 0], true, false]);
    page.unmount();
    route.params.slug = "files";
  });
});
