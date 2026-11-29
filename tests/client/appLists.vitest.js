import { describe, expect, it } from "vitest";
import { SWIPE_THRESHOLD, groupRows, navigationParts, swipeMove } from "../../src/components/apps/appLists.js";

// Lists with headings and swipe, and an app's Settings (D-165).
describe("a list's headings", () => {
  const rows = [
    { id: 1, aisle: "Dairy" },
    { id: 2, aisle: "" },
    { id: 3, aisle: "Bakery" },
    { id: 4, aisle: "Dairy" },
    { id: 5, aisle: null },
    { id: 6, aisle: "Bakery" }
  ];
  const grouped = groupRows(rows, (row) => row.aisle);

  it("come in the order of their first rows, each with its rows in their own order", () => {
    expect(grouped.slice(0, 2)).toEqual([
      { heading: "Dairy", rows: [rows[0], rows[3]] },
      { heading: "Bakery", rows: [rows[2], rows[5]] }
    ]);
  });

  it("put rows with no value last, under Other", () => {
    expect(grouped.at(-1)).toEqual({ heading: "Other", rows: [rows[1], rows[4]] });
  });

  it("leave out Other when every row has a value", () => {
    expect(groupRows([{ aisle: "Dairy" }], (row) => row.aisle).map((group) => group.heading)).toEqual(["Dairy"]);
  });
});

describe("a row's swipe", () => {
  it("runs when let go a threshold of 80 px to the left, and not one px short", () => {
    expect(SWIPE_THRESHOLD).toBe(80);
    expect(swipeMove({ dx: -79, dy: 0, axis: "x" })).toEqual({ axis: "x", offset: -79, passed: false });
    expect(swipeMove({ dx: -80, dy: 0, axis: "x" })).toEqual({ axis: "x", offset: -80, passed: true });
  });

  it("follows the finger left only, at most twice the threshold", () => {
    expect(swipeMove({ dx: 40, dy: 0, axis: "x" })).toEqual({ axis: "x", offset: 0, passed: false });
    expect(swipeMove({ dx: -500, dy: 0, axis: "x" })).toEqual({ axis: "x", offset: -160, passed: true });
  });

  it("waits for a move of 8 px before taking it as a swipe or a scroll", () => {
    expect(swipeMove({ dx: -7, dy: 3 })).toEqual({ axis: null, offset: 0, passed: false });
    expect(swipeMove({ dx: -9, dy: 3 })).toEqual({ axis: "x", offset: -9, passed: false });
  });

  it("leaves the row still when the page is scrolling, however far across the finger goes after", () => {
    expect(swipeMove({ dx: -4, dy: 12 })).toEqual({ axis: "y", offset: 0, passed: false });
    expect(swipeMove({ dx: -200, dy: 12, axis: "y" })).toEqual({ axis: "y", offset: 0, passed: false });
  });
});

describe("an app's Settings", () => {
  it("are the navigation items marked settings, apart from the everyday ones, each in its order", () => {
    const items = [
      { screen: "list", label: "List" },
      { screen: "shops", label: "Shops", settings: true },
      { screen: "run", label: "Shop run", settings: false },
      { screen: "units", label: "Units", settings: true }
    ];
    expect(navigationParts(items)).toEqual({ everyday: [items[0], items[2]], settings: [items[1], items[3]] });
  });
});
