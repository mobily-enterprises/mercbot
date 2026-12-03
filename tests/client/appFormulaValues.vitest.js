import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A screen's formulas see its records as formula records (D-35): built once each time the screen's data changes, never
// again for each formula a part shows. A list of 100 rows whose title and supporting line are formulas built every
// record of the screen again for each formula of each row: 30,400 records for one render. The shared formulas are
// counted as the runtime calls them; the server is a stand-in answering 100 records.
const counts = vi.hoisted(() => ({ records: 0 }));
vi.mock("@local/apps/shared", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    formulaRecord: (table, record) => {
      counts.records += 1;
      return actual.formulaRecord(table, record);
    }
  };
});
const { createScreenRuntime } = await import("../../src/components/apps/appRuntime.js");
const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
const { default: AppList } = await import("../../src/components/apps/AppList.vue");

const ROWS = 100;
const items = {
  id: "t1",
  key: "items",
  label: "Items",
  fields: [
    { key: "name", label: "Name", type: "text", options: {} },
    { key: "city", label: "City", type: "text", options: {} },
    { key: "qty", label: "Quantity", type: "number", options: {} },
    { key: "price", label: "Price", type: "money", options: {} },
    { key: "notes", label: "Notes", type: "longtext", options: {} }
  ]
};
const records = Array.from({ length: ROWS }, (_, index) => ({ id: String(index + 1), name: `Item ${index + 1}`, city: "Perth", qty: index, price: 100 * index, notes: "" }));
const screen = { state: { q: { type: "string" } }, data: { items: { from: "items" } }, content: [] };
const list = { type: "list", rows: "=data.items", title: "=row.name + ' in ' + row.city", supporting: "=string(row.qty) + ' left'" };

async function runningScreen() {
  const runtime = createScreenRuntime({
    slug: "stock", version: "live", tables: [items], screen, screenKey: "list", params: {}, onEffects: () => {}, onError: () => {},
    api: { query: async () => ({ records, total: ROWS, page: { size: ROWS, pages: 1 } }) }
  });
  await runtime.loadAll();
  return runtime;
}
async function render(runtime) {
  const app = createSSRApp({ render: () => h(AppList, { node: list, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1000, clientHeight: 800 } }));
  return renderToString(app);
}

describe("a screen's formulas over its records", () => {
  it("build each record's formula values once a read, not once for each formula a row shows", async () => {
    const runtime = await runningScreen();
    counts.records = 0;
    const html = await render(runtime);
    expect(html).toContain("Item 100 in Perth");
    expect(html).toContain("99 left");
    // The screen's 100 records once, then each row's own record four times: for its title, its supporting line (asked
    // whether it says anything, then shown) and the row its swipe would be sent with.
    expect(counts.records).toBe(ROWS + ROWS * 4);
  });

  it("build them again once the screen's records change, and show the new ones", async () => {
    const runtime = await runningScreen();
    await render(runtime);
    runtime.data.items = [{ ...records[0], name: "Kettle" }];
    counts.records = 0;
    expect(runtime.evaluate("=data.items[0].name")).toBe("Kettle");
    expect(runtime.evaluate("=size(data.items)")).toBe(1);
    expect(counts.records).toBe(1);
  });
});
