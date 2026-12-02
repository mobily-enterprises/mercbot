import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The Data tab's table (D-35) as the person moves from one table to another (a Related or links chip): the records shown
// are the table it's at, whichever read answers last, and the new table starts at its first page. The records route
// answers only when the test says.
const calls = vi.hoisted(() => ({ reads: [], route: null }));
vi.mock("vue-router", () => ({ useRoute: () => calls.route }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    tables: async () => ({ tables: [], people: [] }),
    records: (key, params) => new Promise((resolve) => calls.reads.push({ key, params, answer: () => resolve({
      table: { key, label: key, fields: [] },
      records: [{ id: `${key}-1` }],
      total: 1
    }) }))
  }
}));

const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("the Data tab moved on to another table", () => {
  it("shows the table it's at, even when the one it left answers last", async () => {
    calls.route = reactive({ params: { table: "contacts" } });
    calls.reads.length = 0;
    const page = bareMount(AppsTable);
    calls.route.params.table = "todos";
    await settle();
    calls.route.params.table = "events";
    await settle();
    expect(calls.reads.map((read) => read.key)).toEqual(["todos", "events"]);
    calls.reads[1].answer();
    await settle();
    calls.reads[0].answer();
    await settle();
    expect(page.setup.table.key).toBe("events");
    expect(page.setup.records.map((record) => record.id)).toEqual(["events-1"]);
    expect(page.setup.loading).toBe(false);
    page.unmount();
  });

  it("starts the next table at its first page, in its own order", async () => {
    calls.route = reactive({ params: { table: "contacts" } });
    calls.reads.length = 0;
    const page = bareMount(AppsTable);
    page.setup.onOptions({ page: 3, itemsPerPage: 25, sortBy: [{ key: "f_contacts_name", order: "desc" }] });
    await settle();
    calls.route.params.table = "todos";
    await settle();
    expect(calls.reads.map((read) => [read.key, read.params.page, read.params.sort])).toEqual([["contacts", 3, "f_contacts_name"], ["todos", 1, undefined]]);
    page.unmount();
  });
});
