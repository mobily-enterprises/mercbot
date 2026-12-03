import { describe, expect, it } from "vitest";
import { removalUndo } from "../../src/components/apps/appRuntime.js";

// Removing a record that can be brought back (D-232): no question first; the snackbar says it's removed, with Undo,
// which brings the record back and has every screen on the page read its table again.
describe("the snackbar's Undo after a button removed records", () => {
  const tables = { items: { id: "t_items" }, lines: { id: "t_lines" } };
  const tableNamed = (key) => tables[key];

  it("brings each removed record back, then has the page read their tables again", async () => {
    const calls = [];
    const undo = removalUndo({ removed: [{ table: "items", id: "5" }, { table: "lines", id: "9" }] }, {
      tableNamed,
      restore: async (table, id) => calls.push(["restore", table, id]),
      heard: (ids) => calls.push(["heard", ids])
    });
    expect(undo.label).toBe("Undo");
    await undo.run();
    expect(calls).toEqual([["restore", "items", "5"], ["restore", "lines", "9"], ["heard", ["t_items", "t_lines"]]]);
  });

  it("isn't offered when the button removed nothing, or only a draft's practice records", () => {
    expect(removalUndo({ effects: [{ notify: "Saved." }] }, { tableNamed })).toBe(null);
    expect(removalUndo({ practice: { changes: [{ action: "obsolete" }] } }, { tableNamed })).toBe(null);
  });
});
