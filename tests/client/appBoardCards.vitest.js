import { describe, expect, it } from "vitest";
import { useBoardCards } from "../../src/components/apps/useBoardCards.js";

// A board's, calendar's or timeline's card (D-198) shows a plain field as a list's line does: a link by its record's
// name, never its id; a formula says what it says.
describe("a board card's words", () => {
  const posts = {
    key: "posts",
    fields: [
      { key: "title", type: "text", options: {} },
      { key: "channel", type: "link", options: { target: "t_channels" } }
    ]
  };
  const runtime = {
    data: { shown: [] },
    loading: new Set(),
    referenced: () => "shown",
    queryTable: () => posts,
    rowScope: (_rows, record) => ({ values: { row: { ...record, channel: record.channel?.id ?? "" } } }),
    evaluate: (setting, scope) => (setting === "=row.channel" ? scope.values.row.channel : `${scope.values.row.title}!`)
  };
  const card = (subtitle) => useBoardCards({ node: { rows: "=data.shown", title: "=row.title + \"!\"", subtitle }, path: "content/0" }, runtime);
  const record = { id: "7", title: "Winter blend", channel: { id: "4016", label: "Lantern on X" } };

  it("names a linked record by its title", () => {
    expect(card("=row.channel").subtitleOf(record)).toBe("Lantern on X");
    expect(card("=row.channel").subtitleOf({ ...record, channel: null })).toBe("");
  });

  it("says what a formula works out", () => {
    expect(card("=row.channel").titleOf(record)).toBe("Winter blend!");
  });
});
