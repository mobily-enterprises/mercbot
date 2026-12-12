import { describe, expect, it, vi } from "vitest";

// Removing a record that can be brought back (D-232): no question first; the snackbar says it's removed, with Undo,
// which brings the record back and has every screen on the page read its table again. The Data routes' restore and the
// page's news of changed tables are stand-ins at the module's edge, noting what they were asked.
const calls = vi.hoisted(() => []);
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: { restoreRecord: async (table, id) => calls.push(["restore", table, id]) }
}));
vi.mock("../../src/components/apps/useLiveData.js", async (original) => ({
  ...(await original()),
  heardOnThisPage: (ids) => calls.push(["heard", ids])
}));
const { removalUndo } = await import("../../src/components/apps/appRuntime.js");

describe("the snackbar's Undo after a button removed records", () => {
  const tables = { items: { id: "t_items" }, lines: { id: "t_lines" } };
  const tableNamed = (key) => tables[key];

  it("brings each removed record back, then has the page read their tables again", async () => {
    calls.length = 0;
    const undo = removalUndo({ removed: [{ table: "items", id: "5" }, { table: "lines", id: "9" }, { table: "items", id: "6" }] }, { tableNamed });
    expect(undo.label).toBe("Undo");
    await undo.run();
    expect(calls).toEqual([["restore", "items", "5"], ["restore", "lines", "9"], ["restore", "items", "6"], ["heard", ["t_items", "t_lines"]]]);
  });

  it("isn't offered when the button removed nothing", () => {
    expect(removalUndo({ effects: [{ notify: "Saved." }] }, { tableNamed })).toBe(null);
  });

  it("isn't offered when the button removed only a draft's practice records", () => {
    expect(removalUndo({ practice: { changes: [{ action: "obsolete" }] } }, { tableNamed })).toBe(null);
  });
});
