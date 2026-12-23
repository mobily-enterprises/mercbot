import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppNode from "../../src/components/apps/AppNode.vue";
import { VIcon } from "vuetify/components/VIcon";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";
import { rendered } from "./ssrRendered.js";

// A status chip is Material 3's 32px chip wherever it shows (the chip part, a list row's trailing chip, a table column's
// chip), never Vuetify's small 24px one; a table column's chip takes a tone, as the chip part's and a row's do; and a
// chip with no words isn't drawn.

const ROWS = [{ id: "1", name: "Call Ana", state: "Overdue", tone: "danger", amount: 3 }];
// A row whose status is empty (a record saved before its field had a default).
const BLANK_ROWS = [{ id: "2", name: "Call Ben", state: "", tone: "", amount: 1 }];
function screenRuntime(rows = ROWS) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "todos" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: null }),
    evaluate: (setting, scope = {}) => (typeof setting === "string" && setting.startsWith("=") ? scope.values?.row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]] : setting)
  });
}
const draw = async (component, node, rows = ROWS) => (await rendered(component, { node, path: "content/0" }, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: screenRuntime(rows) } })).html;
/** The size classes of every chip drawn. */
const chipSizes = (html) => [...html.matchAll(/class="v-chip [^"]*"/gu)].map((found) => /v-chip--size-(\w+)/u.exec(found[0])?.[1]);
/** The opening tag of the first chip drawn. */
const chipTag = (html) => /<span class="v-chip [^>]*>/u.exec(html)?.[0] || "";
/** The drawings (each svg path) in `html`. */
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
/** The chip's own markup, from its opening tag to its close. */
const chipOf = (html) => html.slice(html.indexOf('<span class="v-chip '), html.indexOf("</span>", html.indexOf("v-chip__content")));
const table = (column) => ({ type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "State", value: "=row.state", display: "chip", ...column }], empty: "None." });

describe("a status chip", () => {
  it("is the default 32px size as the chip part", async () => {
    expect(chipSizes(await draw(AppNode, { type: "chip", value: "Soon", tone: "warning" }))).toEqual(["default"]);
  });

  it("is the default 32px size at a list row's end", async () => {
    expect(chipSizes(await draw(AppList, { type: "list", rows: "=data.all", title: "=row.name", trailing: { chip: { value: "=row.state" } }, empty: "None." }))).toEqual(["default"]);
  });

  it("is the default 32px size in a table column", async () => {
    expect(chipSizes(await draw(AppNode, table({})))).toEqual(["default"]);
  });

  it("in a table column takes its tone from a formula of the row: its colour and icon", async () => {
    const html = await draw(AppNode, table({ tone: "=row.tone" }));
    const alert = drawings((await rendered(VIcon, { icon: ICON_PATHS.alert })).html);
    expect([chipTag(html).includes("text-error"), drawings(chipOf(html))]).toEqual([true, alert]);
  });

  // Its words are what it says: with none (a record whose status is empty), no empty pill is drawn.
  it("isn't drawn as the chip part when its words are empty", async () => {
    expect(chipSizes(await draw(AppNode, { type: "chip", value: "", tone: "warning" }))).toEqual([]);
  });

  it("isn't drawn in a table column for a row whose value is empty", async () => {
    expect(chipSizes(await draw(AppNode, table({}), BLANK_ROWS))).toEqual([]);
  });
});
