import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The Data tab's table (D-35) as the person moves from one table to another (a Related or links chip): the records shown
// are the table it's at, whichever read answers last, and the new table starts at its first page. The records route
// answers only when the test says.
const calls = vi.hoisted(() => ({ reads: [], route: null, histories: [], historyDown: false }));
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
    // A record's history, 2 changes a page: its creation on the second.
    recordHistory: async (key, id, before) => {
      calls.histories.push(before);
      if (calls.historyDown) throw Object.assign(new Error(""), { status: 503 });
      return before
        ? { events: [{ id: "1", action: "create", changes: {} }], more: false }
        : { events: [{ id: "3", action: "update", changes: {} }, { id: "2", action: "update", changes: {} }], more: true };
    },
    records: (key, params) => new Promise((resolve, reject) => calls.reads.push({ key, params, refuse: (error) => reject(error), answer: () => resolve({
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

describe("a record's history", () => {
  it("shows its older changes, down to its creation, when asked", async () => {
    calls.route = reactive({ params: { table: "contacts" } });
    calls.histories.length = 0;
    const page = bareMount(AppsTable);
    await page.setup.openHistory({ id: "7" });
    expect([page.setup.history.events.map((event) => event.id), page.setup.history.more]).toEqual([["3", "2"], true]);
    await page.setup.moreHistory();
    expect([page.setup.history.events.map((event) => event.action), page.setup.history.more]).toEqual([["update", "update", "create"], false]);
    expect(calls.histories).toEqual([null, "2"]);
    page.unmount();
  });
});

describe("the Data tab when a read fails or finds nothing", () => {
  it("says the server's own words when it refused the table, and reads it again on Try again", async () => {
    calls.route = reactive({ params: { table: "salaries" } });
    calls.reads.length = 0;
    const page = bareMount(AppsTable);
    page.setup.load();
    calls.reads[0].refuse(Object.assign(new Error("Only the people this table's owners chose can see its records."), { status: 403 }));
    await settle();
    expect([page.setup.problem, page.setup.noData]).toEqual(["Only the people this table's owners chose can see its records.", ""]);
    page.setup.load();
    calls.reads[1].answer();
    await settle();
    expect([page.setup.problem, page.setup.records.map((record) => record.id)]).toEqual(["", ["salaries-1"]]);
    page.unmount();
  });

  it("says nothing matches a search, which it offers to clear, and a table with none that it has none yet", async () => {
    calls.route = reactive({ params: { table: "contacts" } });
    const page = bareMount(AppsTable);
    expect(page.setup.noData).toBe("No records yet.");
    page.setup.search = "zebra";
    expect(page.setup.noData).toBe("Nothing matches that search.");
    page.setup.clearSearch();
    expect(page.setup.search).toBe("");
    page.unmount();
  });

  it("says a record's history couldn't load, with Try again, never that it has no changes", async () => {
    calls.route = reactive({ params: { table: "contacts" } });
    calls.historyDown = true;
    const page = bareMount(AppsTable);
    await page.setup.openHistory({ id: "7" });
    expect([page.setup.history.problem, page.setup.history.events]).toEqual(["The history couldn't load.", []]);
    calls.historyDown = false;
    await page.setup.moreHistory();
    expect([page.setup.history.problem, page.setup.history.events.map((event) => event.id)]).toEqual(["", ["3", "2"]]);
    page.unmount();
  });
});


// A record's picture in the Data tab that couldn't load (its file gone, or the network down) says so in its 32px box,
// still the link to its file, named for a screen reader, never an empty box (the person's standing rule, 3 Dec).
describe("a record's picture that couldn't load", () => {
  it("shows the picture icon in the thumbnail's box, named for the picture; the other record's picture stays", async () => {
    const { createSSRApp, h } = await import("vue");
    const { VLayout } = await import("vuetify/components/VLayout");
    const { renderToString } = await import("vue/server-renderer");
    const { createVuetify } = await import("vuetify");
    const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
    const { theme } = await import("../../src/theme/index.js");
    calls.route = reactive({ params: { table: "plants" } });
    const fern = { path: "/files/db/plants/1/fern.jpg", name: "fern.jpg" };
    // The page's drawers take their place in the shell's layout.
    const app = createSSRApp({ render: () => h(VLayout, () => h(AppsTable)) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({ serverPrefetch() {
      if (this.$.type !== AppsTable) return;
      const page = this.$.setupState;
      page.table = { key: "plants", label: "Plants", fields: [{ id: "f_photo", key: "photo", label: "Photo", type: "image" }] };
      page.records = [{ id: "1", f_photo: fern }, { id: "2", f_photo: { path: "/files/db/plants/2/basil.jpg", name: "basil.jpg" } }];
      page.total = 2;
      page.loading = false;
      page.pictureFailed(fern.path);
    } });
    const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
    expect(html).toMatch(/<div class="app-picture-failed bg-surface-container-low rounded-sm" role="img" aria-label="Picture that couldn't load: fern\.jpg" style="width:32px;height:32px;"><i[^>]*aria-hidden="true"/u);
    expect(html.match(/role="img" aria-label="Picture that couldn't load/gu)).toHaveLength(1);
    expect(html).toMatch(/<div class="v-responsive v-img[^"]*" style="height:32px;width:32px;" aria-label="basil\.jpg" role="img">/u);
  });
});
