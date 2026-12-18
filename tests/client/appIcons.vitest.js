import { describe, expect, it } from "vitest";
import { ICONS } from "@local/apps/shared";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";
import { appGlyph } from "../../src/components/apps/appGlyph.js";

// Every icon a part may name (check.js ICONS) is drawn: the save check never accepts a name the screen can't show.
describe("the parts' icons", () => {
  it("draws every icon the save check accepts", () => {
    expect(ICONS.filter((name) => !ICON_PATHS[name])).toEqual([]);
  });
});

// A screen shows any app icon (D-307): a bin and a plate, drawn with their own pictures, not the parts' fixed few.
describe("app icons on a screen", () => {
  it("a bin and a plate are icons a part may give, each drawn as its app icon", () => {
    expect([ICONS.includes("delete"), ICONS.includes("dinnerDining"), ICON_PATHS.delete, ICON_PATHS.dinnerDining]).toEqual([
      true, true, appGlyph("delete"), appGlyph("dinnerDining")
    ]);
  });
});

// A week has its own icon (UI pass, the templates' review): Calendar's Week and Month destinations both drew the month's
// calendar, so its rail and bar showed two of the same.
describe("the week icon", () => {
  it("is a name a part may give, drawn as Material's week view", async () => {
    expect([ICONS.includes("week"), ICON_PATHS.week]).toEqual([true, appGlyph("calendarViewWeek")]);
  });

  it("is Calendar's Week destination's, apart from its Month's", async () => {
    const { default: calendar } = await import("../../packages/apps/templates/calendar.json");
    const icon = (screen) => calendar.definition.navigation.items.find((item) => item.screen === screen)?.icon;
    expect([icon("week"), icon("month")]).toEqual(["week", "calendar"]);
  });
});
