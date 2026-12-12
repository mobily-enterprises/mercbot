import { describe, expect, it } from "vitest";
import { searchHelp, searchablePage } from "../../src/components/help/helpSearch.js";

// The help centre's search (helpSearch.js) shows at most the 8 pages that best match, best first. Here 10 pages have
// the word: page-N has it N times in its text (5 at most count), and page-6 to page-10 in 1 to 5 headings too (3 each),
// so each scores more than the one before.
const PAGES = Array.from({ length: 10 }, (_, at) => searchablePage({
  slug: `page-${at + 1}`,
  title: `Page ${at + 1}`,
  text: `${"## drive\n".repeat(Math.max(0, at - 4))}${"drive ".repeat(Math.min(at + 1, 5))}`
}));

describe("the help centre's search", () => {
  it("shows the 8 pages that best match, best first", () => {
    expect(searchHelp("drive", PAGES).map((entry) => [entry.slug, entry.score])).toEqual([
      ["page-10", 20], ["page-9", 17], ["page-8", 14], ["page-7", 11], ["page-6", 8], ["page-5", 5], ["page-4", 4], ["page-3", 3]
    ]);
  });
});
