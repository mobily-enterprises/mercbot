import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { rendered } from "./ssrRendered.js";
import { rule, stylesOf } from "./componentStyles.js";

// A table's figures (numbers, money, dates) end on the column's right edge in digits of one width, so they read down the
// column; its heading lines up with them. Words stay at the start.

const FIELDS = [
  { key: "name", label: "Name", type: "text" },
  { key: "qty", label: "Qty", type: "number" },
  { key: "cost", label: "Cost", type: "money" },
  { key: "bought", label: "Bought", type: "date" }
];
const ROWS = [{ id: "1", name: "Milk", qty: 2, cost: 150, bought: "2026-12-01" }];
function screenRuntime() {
  return reactive({
    data: { all: ROWS },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: ROWS.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => ({ key: "items", fields: FIELDS }),
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { key: "items", fields: FIELDS } }),
    evaluate: (setting, scope = {}) => (typeof setting === "string" && setting.startsWith("=") ? scope.values?.row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]] : setting)
  });
}
const node = { type: "table", rows: "=data.all", columns: ["name", "qty", "cost", "bought"].map((key) => ({ label: key, value: `=row.${key}` })), empty: "None." };
async function cells(tag) {
  const { html } = await rendered(AppNode, { node, path: "content/0" }, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: screenRuntime() } });
  return [...html.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>`, "gu"))].map((found) => (/\sclass="([^"]*)"/u.exec(found[0])?.[1] || "").split(" ").includes("app-table__figure"));
}

describe("a table's figures", () => {
  it("are the number, money and date columns' cells", async () => {
    expect(await cells("td")).toEqual([false, true, true, true]);
  });

  it("have their headings lined up with them", async () => {
    expect(await cells("th")).toEqual([false, true, true, true]);
  });

  it("end on the right in digits of one width", () => {
    expect(rule(stylesOf("components/apps/AppNode.vue"), ".app-table__figure")).toEqual({ "text-align": "end", "font-variant-numeric": "tabular-nums" });
  });
});
