import { describe, expect, it } from "vitest";
import { formatSize } from "../../src/components/mercbot/filesApi.js";
import { sizeInWords } from "../../packages/bots/src/server/commandTools.js";

// A bot's command answer gives each file it changed with its size (commandTools.js sizeInWords), which the bot says: the
// same words as the file's card (formatSize), so "326 KB" in the reply never sits over a card saying 318 KB (bug 100).
describe("a file's size", () => {
  it("is said by the bots as its card shows it", () => {
    const sizes = [0, 12, 1023, 1024, 326_000, 1_048_575, 1_048_576, 4_404_019, 1024 ** 3 - 1, 1024 ** 3, 1.5 * 1024 ** 3];
    expect(sizes.map(sizeInWords)).toEqual(sizes.map(formatSize));
  });
});
