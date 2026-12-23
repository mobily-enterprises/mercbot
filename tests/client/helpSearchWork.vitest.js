import { describe, expect, it, vi } from "vitest";
import { reactive } from "vue";
import { bareMount } from "./bareMount.js";
import { searchHelp, searchablePage } from "../../src/components/help/helpSearch.js";

// The help centre's search (helpSearch.js): what it finds and how it ranks it, and the work a keystroke costs. The pages
// are read once, the first time something is typed, and made ready to search then; a keystroke only looks through
// them. The ranking's pages are made up here; the keystrokes' are Mercbot's own help/ files, whose ranking
// is that same ranking's. The router is a stand-in.
const route = reactive({ params: { slug: "files" }, hash: "" });
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/help${path}` }) }));
const { default: HelpCentre } = await import("../../src/components/help/HelpCentre.vue");

const PAGES = [
  { slug: "files", title: "Files", text: "# Files\n## Sharing files\nKeep files here. files files files files." },
  { slug: "chats", title: "Chats", text: "A chat can hold files.\n### Files of a chat\n" },
  { slug: "bots", title: "Bots", text: "Nothing here." }
].map(searchablePage);
const found = (query) => searchHelp(query, PAGES).map((entry) => [entry.slug, entry.score, entry.snippet]);

describe("the help centre's ranking", () => {
  it("scores 10 for a word in the title, 3 for each heading with it and 1 for each time in the text, up to 5", () => {
    expect(found("files")).toEqual([
      ["files", 21, "Files Sharing files Keep files here. files files files files."],
      ["chats", 5, "A chat can hold files. Files of a chat"]
    ]);
  });

  it("finds only the pages with every word, adding up each word's score", () => {
    expect(found("files chat")).toEqual([["chats", 20, "A chat can hold files. Files of a chat"]]);
    expect(found("  ")).toEqual([]);
  });
});

describe("a keystroke in the help centre's search", () => {
  it("lower-cases no page's text once the pages are read", async () => {
    vi.stubGlobal("window", { scrollTo: () => {}, location: { origin: "http://mercbot.test" } });
    vi.stubGlobal("document", { title: "", getElementById: () => null });
    const page = bareMount(HelpCentre);
    await vi.waitFor(() => expect(page.setup.raw).not.toBe(""));
    page.setup.query = "f";
    await vi.waitFor(() => expect(page.setup.results.length).toBeGreaterThan(0));
    // Every help page is longer than 3,000 characters; a title or what's typed is far shorter.
    const lowerCase = String.prototype.toLowerCase;
    let pageTexts = 0;
    const found = {};
    String.prototype.toLowerCase = function lowerCaseCounted() {
      if (this.length >= 3000) pageTexts += 1;
      return lowerCase.call(this);
    };
    try {
      for (const typed of ["fi", "fil", "file", "files", "files ", "files i", "files in"]) {
        page.setup.query = typed;
        found[typed] = page.setup.results.map((entry) => entry.slug);
      }
    } finally {
      String.prototype.toLowerCase = lowerCase;
    }
    // Each keystroke found what the ranking (proved above on pages of its own) finds in the pages read once, whatever
    // Mercbot's help pages say today.
    const ranked = Object.fromEntries(Object.keys(found).map((typed) => [typed, searchHelp(typed, page.setup.everything).map((entry) => entry.slug)]));
    expect([pageTexts, found]).toEqual([0, ranked]);
    expect(found["files in"].length).toBeGreaterThan(0);
    page.unmount();
  });
});
