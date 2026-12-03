import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The audit trail's lines (D-35) name a table's fields as people see them, by their labels, never by the keys the
// Builder stores them under; a field the page doesn't know (removed since) keeps its key. The routes are stand-ins.
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    tables: async () => ({ tables: [{ id: "t", label: "Orders", fields: [{ id: "f1", key: "due_on", label: "Due date", type: "date" }, { id: "f2", key: "total", label: "Total", type: "money" }] }] }),
    list: async () => ({ apps: [] }),
    activity: async () => ({ events: [], actors: [] })
  }
}));

const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("the activity list's words", () => {
  it("names an added field and a changed formula by the field's label", async () => {
    const list = bareMount(AppsActivity);
    await settle();
    const line = (changes) => list.setup.summary({ id: "1", action: "schema", tableId: "t", changes });
    expect([
      line({ addedField: { id: "f1", key: "due_on", type: "date" } }),
      line({ changedFormula: { id: "f2", key: "total", from: "=a", to: "=b" } }),
      line({ addedField: { id: "f9", key: "old_note", type: "text" } })
    ]).toEqual(["added the field Due date to Orders", "changed how Total is calculated", "added the field old_note to Orders"]);
    list.unmount();
  });
});
