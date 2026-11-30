import { describe, expect, it } from "vitest";
import { ICONS } from "@local/apps/shared";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";

// Every icon a part may name (check.js ICONS) is drawn: the save check never accepts a name the screen can't show.
describe("the parts' icons", () => {
  it("draws every icon the save check accepts", () => {
    expect(ICONS.filter((name) => !ICON_PATHS[name])).toEqual([]);
  });
});
