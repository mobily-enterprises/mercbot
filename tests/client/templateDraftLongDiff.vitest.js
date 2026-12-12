import { describe, expect, it } from "vitest";
import { wordDiff } from "../../src/components/mercbot/templateDraft.js";

// The draft screen highlights what a change made word by word (templateDraft.js wordDiff), building a table of every
// word before against every word after. Past four million comparisons (two texts of some 2,000 words each) that table
// would hold the page, so the whole part shows as replaced instead.

/** `count` words, "w0 w1 …", the one at `swap` (if any) changed. */
const words = (count, swap = -1) => Array.from({ length: count }, (_, at) => (at === swap ? "changed" : `w${at}`)).join(" ");

describe("a long part's change", () => {
  it("past four million comparisons, shows the whole part removed and the new one added", () => {
    const before = words(2001);
    const after = words(2001, 1000);
    expect(wordDiff(before, after)).toEqual([{ text: before, change: "removed" }, { text: after, change: "added" }]);
  });

  it("at four million comparisons, still shows only the word that changed", () => {
    const before = words(2000);
    const after = words(2000, 1000);
    expect(wordDiff(before, after)).toEqual([
      { text: `${words(1000)} `, change: "kept" },
      { text: "w1000 ", change: "removed" },
      { text: "changed ", change: "added" },
      { text: before.slice(before.indexOf("w1001")), change: "kept" }
    ]);
  });
});
