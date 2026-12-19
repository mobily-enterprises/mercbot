import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { VLayout } from "vuetify/components/VLayout";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { wordsIn } from "./ssrRendered.js";

// A table of My data (D-35) as it says what it is: Private (D-138) and Each person's own (D-145) beside its name, what it
// links to, is linked from and is extended by (D-130), which of its fields search and sorting leave out (D-78), a table
// the home doesn't have, its search's pause, and what an export says. The tables routes and the export are stand-ins:
// what they answer is set per test, and each read is noted.
const route = vi.hoisted(() => ({ table: "orders" }));
const server = vi.hoisted(() => ({ tables: [], table: null, reads: [], refusal: null, exported: null }));
vi.mock("vue-router", () => ({ useRoute: () => reactive({ params: { table: route.table } }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
vi.mock("../../src/components/apps/RecordDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/FieldRemoval.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/sheets.js", async (original) => ({
  ...(await original()),
  exportTable: async () => server.exported()
}));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    tables: async () => ({ tables: server.tables, people: [], canManage: true }),
    records: async (key, params) => {
      server.reads.push({ key, ...params });
      if (server.refusal) throw server.refusal;
      return { table: server.table, records: [], total: 0 };
    }
  }
}));
const { default: AppsTable } = await import("../../src/components/apps/AppsTable.vue");

const field = (id, label, extra = {}) => ({ id, key: id, label, type: "text", ...extra });
const ORDERS = { id: "t2", key: "orders", label: "Orders", fields: [field("o1", "Name")] };

/** The home's tables and the open one's as `given` sets them, the reads none. */
function serve(given = {}) {
  Object.assign(server, { tables: [ORDERS], table: ORDERS, reads: [], refusal: null, exported: null }, given);
  route.table = server.table?.key || "orders";
}

/** The table's page drawn after `steps` (its setup, its tables and records read): its HTML. */
async function drawn(steps = () => {}) {
  const app = createSSRApp({ render: () => h(VLayout, () => h(AppsTable)) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  app.mixin({ async serverPrefetch() {
    if (this.$.type !== AppsTable) return;
    await this.$.setupState.loadTables();
    await this.$.setupState.load();
    await steps(this.$.setupState);
  } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
}

afterEach(() => vi.useRealTimers());

describe("a table's chips beside its name", () => {
  it("say Private for a table not open to everyone", async () => {
    const locked = { ...ORDERS, access: { read: "managers", change: "everyone" } };
    serve({ tables: [locked], table: locked });
    const html = await drawn();
    expect([wordsIn(html, /data-testid="apps-table-private"/u), wordsIn(html, /data-testid="apps-table-personal"/u)]).toEqual([["Private"], []]);
  });

  it("say Each person's own for a table with an owner field", async () => {
    const own = { ...ORDERS, fields: [...ORDERS.fields, field("o9", "Whose", { type: "person", options: { owner: true } })] };
    serve({ tables: [own], table: own });
    const html = await drawn();
    expect([wordsIn(html, /data-testid="apps-table-private"/u), wordsIn(html, /data-testid="apps-table-personal"/u)]).toEqual([[], ["Each person's own"]]);
  });

  it("are none for a table everyone shares", async () => {
    serve();
    const html = await drawn();
    expect([wordsIn(html, /data-testid="apps-table-private"/u), wordsIn(html, /data-testid="apps-table-personal"/u)]).toEqual([[], []]);
  });
});

describe("a table's links", () => {
  const COMPANIES = { id: "t1", key: "companies", label: "Companies", fields: [field("c1", "Name")] };
  const link = (id, target, unique = false) => field(id, id, { type: "link", options: { target, unique } });

  it("name what it links to, what links to it and what extends it, each in its group", async () => {
    const orders = { ...ORDERS, fields: [...ORDERS.fields, link("o2", "t1")] };
    const lines = { id: "t3", key: "lines", label: "Order lines", fields: [link("l1", "t2")] };
    const delivery = { id: "t4", key: "delivery", label: "Delivery details", fields: [link("d1", "t2", true)] };
    serve({ tables: [COMPANIES, orders, lines, delivery], table: orders });
    const html = await drawn();
    expect(wordsIn(html, /data-testid="apps-table-links"/u)).toEqual(["Links to Companies Linked from Order lines Extended by Delivery details"]);
  });

  it("leave out a group with no table in it", async () => {
    const lines = { id: "t3", key: "lines", label: "Order lines", fields: [link("l1", "t2")] };
    serve({ tables: [COMPANIES, ORDERS, lines], table: ORDERS });
    const html = await drawn();
    expect(wordsIn(html, /data-testid="apps-table-links"/u)).toEqual(["Linked from Order lines"]);
  });

  it("aren't shown for a table with none", async () => {
    serve({ tables: [COMPANIES, ORDERS], table: ORDERS });
    const html = await drawn();
    expect(html.includes('data-testid="apps-table-links"')).toBe(false);
  });
});

describe("a table's calculated fields", () => {
  const total = field("o3", "Total", { type: "money", options: { formula: "=price * quantity" } });
  const tax = field("o4", "Tax", { type: "money", options: { formula: "=total / 5" } });

  it("are named as left out of search and sorting, \"it's\" for one", async () => {
    const orders = { ...ORDERS, fields: [...ORDERS.fields, total] };
    serve({ tables: [orders], table: orders });
    expect(wordsIn(await drawn(), /data-testid="apps-table-calculated-note"/u)).toEqual(["Search and sorting leave out Total: it's calculated each time a record is shown, not stored."]);
  });

  it("are named as left out of search and sorting, \"they're\" for two", async () => {
    const orders = { ...ORDERS, fields: [...ORDERS.fields, total, tax] };
    serve({ tables: [orders], table: orders });
    expect(wordsIn(await drawn(), /data-testid="apps-table-calculated-note"/u)).toEqual(["Search and sorting leave out Total, Tax: they're calculated each time a record is shown, not stored."]);
  });

  it("aren't mentioned in a table with none", async () => {
    serve();
    expect((await drawn()).includes("apps-table-calculated-note")).toBe(false);
  });

  it("are explained in its Fields", async () => {
    const orders = { ...ORDERS, fields: [...ORDERS.fields, total] };
    serve({ tables: [orders], table: orders });
    const html = await drawn((setup) => Object.assign(setup.fieldsDialog, { open: true, removing: null }));
    expect(wordsIn(html, /data-testid="apps-fields-calculated-note"/u)).toEqual([
      "Calculated fields aren't stored, so lists can't group by them, and filter or sort by one only when it's a number worked out by adding, subtracting, multiplying or dividing number fields. If you need more, ask the Builder for a stored field instead."
    ]);
  });

  it("aren't explained in the Fields of a table with none", async () => {
    serve();
    const html = await drawn((setup) => Object.assign(setup.fieldsDialog, { open: true, removing: null }));
    expect([html.includes("Fields of Orders"), html.includes("apps-fields-calculated-note")]).toEqual([true, false]);
  });
});

describe("a table the home doesn't have", () => {
  it("says it doesn't exist in this home", async () => {
    serve({ refusal: Object.assign(new Error("Not found."), { status: 404 }) });
    const page = bareMount(AppsTable);
    await page.setup.load();
    expect(page.setup.problem).toBe("This table doesn't exist in this home.");
    page.unmount();
  });
});

describe("a table's search", () => {
  it("reads nothing until the typing has paused 300 ms, then reads once, from the first page, for the words typed", async () => {
    vi.useFakeTimers();
    serve();
    const page = bareMount(AppsTable);
    page.setup.onOptions({ page: 3, itemsPerPage: 25, sortBy: [] });
    await vi.advanceTimersByTimeAsync(0);
    server.reads.length = 0;
    page.setup.search = "ze";
    await vi.advanceTimersByTimeAsync(200);
    page.setup.search = "zebra";
    await vi.advanceTimersByTimeAsync(299);
    const before = server.reads.length;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, server.reads.map((read) => [read.page, read.search])]).toEqual([0, [[1, "zebra"]]]);
    page.unmount();
  });
});

describe("a table's export", () => {
  it("says it exported the one record", async () => {
    serve({ exported: () => 1 });
    const page = bareMount(AppsTable);
    await page.setup.download("csv");
    expect([page.setup.snackbar.text, page.setup.snackbar.color, page.setup.exporting]).toEqual(["Exported 1 record.", undefined, false]);
    page.unmount();
  });

  it("says how many records it exported", async () => {
    serve({ exported: () => 3 });
    const page = bareMount(AppsTable);
    await page.setup.download("xlsx");
    expect(page.setup.snackbar.text).toBe("Exported 3 records.");
    page.unmount();
  });

  it("says the server's own words, in the error colour, when it refused the export", async () => {
    serve({ exported: () => { throw Object.assign(new Error("Only the people this table's owners chose can see its records."), { status: 403 }); } });
    const page = bareMount(AppsTable);
    await page.setup.download("csv");
    expect([page.setup.snackbar.text, page.setup.snackbar.color, page.setup.exporting]).toEqual(["Only the people this table's owners chose can see its records.", "error", false]);
    page.unmount();
  });

  it("says that didn't work, in the error colour, when the server failed", async () => {
    serve({ exported: () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); } });
    const page = bareMount(AppsTable);
    await page.setup.download("csv");
    expect([page.setup.snackbar.text, page.setup.snackbar.color]).toEqual(["That didn't work. Something went wrong on Mercbot's side. Try again.", "error"]);
    page.unmount();
  });
});
