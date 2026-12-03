import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The Data tab's table (D-35) as a person uses it: marking a record obsolete can be taken back, so it happens at once and
// its snackbar offers Undo, which restores the record; and its Fields list names each field's type in words, never the
// field's stored key or the type's code. The records routes are stand-ins.
const calls = vi.hoisted(() => ({ obsolete: [], restored: [] }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ params: { table: "contacts" } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
const contacts = { id: "t1", key: "contacts", label: "Contacts", titleFieldId: "f1", fields: [{ id: "f1", key: "name", label: "Name", type: "text" }] };
const orders = {
  id: "t2",
  key: "orders",
  label: "Orders",
  fields: [
    { id: "o1", key: "placed_on", label: "Placed on", type: "date" },
    { id: "o2", key: "paid", label: "Paid", type: "yesno" },
    { id: "o3", key: "customer", label: "Customer", type: "link", options: { target: "t1" } },
    { id: "o4", key: "total", label: "Total", type: "money", options: { formula: "=price * quantity" } }
  ]
};
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    tables: async () => ({ tables: [contacts, orders], people: [] }),
    records: async () => ({ table: contacts, records: [{ id: "12", f1: "Ann Lee" }], total: 1 }),
    obsoleteRecord: async (table, id) => calls.obsolete.push(`${table}/${id}`),
    restoreRecord: async (table, id) => calls.restored.push(`${table}/${id}`)
  }
}));

const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("a table's records", () => {
  it("marks a record obsolete at once and offers Undo, which restores it", async () => {
    const page = bareMount(AppsTable);
    // The table reads its first page as its data table asks for it (its options), which a bare mount draws none of.
    await page.setup.load();
    await page.setup.setObsolete({ id: "12", f1: "Ann Lee" }, true);
    expect(calls.obsolete).toEqual(["contacts/12"]);
    expect([page.setup.snackbar.text, page.setup.snackbar.action?.label]).toEqual(["Ann Lee is marked obsolete. It's hidden, not deleted.", "Undo"]);
    await page.setup.snackbar.action.run();
    await settle();
    expect(calls.restored).toEqual(["contacts/12"]);
    expect([page.setup.snackbar.text, page.setup.snackbar.action]).toEqual(["Ann Lee is back.", null]);
    page.unmount();
  });

  it("names each field's type in words in its Fields list, never its stored key", async () => {
    const page = bareMount(AppsTable);
    await settle();
    expect(orders.fields.map((field) => page.setup.fieldWords(field))).toEqual([
      "Date",
      "Yes or no",
      "Link to Contacts",
      "Money · calculated: =price * quantity"
    ]);
    page.unmount();
  });
});
