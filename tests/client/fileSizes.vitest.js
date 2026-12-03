import { describe, expect, it } from "vitest";
import { formatSize } from "../../src/components/mercbot/filesApi.js";

// A file's size as the chat's file cards and the composer show it: bytes, KB, MB or GB, and nothing at all for a file
// whose size isn't known (an attachment or a card saved without one), never "NaN KB" or "undefined B".
describe("a file's size", () => {
  it("reads in bytes, KB, MB and GB", () => {
    expect([formatSize(0), formatSize(900), formatSize(2048), formatSize(5 * 1048576), formatSize(3 * 1024 ** 3)]).toEqual(["0 B", "900 B", "2 KB", "5.0 MB", "3.0 GB"]);
  });

  it("is nothing for a file whose size isn't known", () => {
    expect([formatSize(undefined), formatSize(null), formatSize("")]).toEqual(["", "", ""]);
  });
});
