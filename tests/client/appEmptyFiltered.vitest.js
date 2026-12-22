import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { createScreenRuntime, emptyOf } from "../../src/components/apps/appRuntime.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppList from "../../src/components/apps/AppList.vue";
import { rendered } from "./ssrRendered.js";

// A list or table with nothing to show (D-167), as a person meets it: one the screen's search box or filter narrowed
// says nothing matches and offers to clear them, which a first use's "Nothing here yet." doesn't; a table's empty state
// sits under the table, in the width the person sees, never in a cell as wide as the table's columns scroll; and the
// fields of a toolbar row (a search box, a filter, a button) keep a width they can be read at, wrapping first.
const contacts = { id: "t1", key: "contacts", label: "Contacts", fields: [{ key: "name", label: "Name", type: "text", options: {} }] };
const screen = {
  state: { q: { type: "string" }, tag: { type: "string" }, week: { type: "string", default: "this" } },
  data: { people: { from: "contacts", where: "=row.name.contains(state.q) && state.tag == state.tag && state.week != ''" } },
  content: []
};

describe("a screen's lists narrowed by its search box or filters", () => {
  it("know which of the screen's values narrow them, and clearing them sets those back", () => {
    const runtime = createScreenRuntime({ slug: "contacts", version: "live", tables: [contacts], screen, screenKey: "list", params: {}, onEffects: () => {}, onError: () => {}, api: { query: async () => ({ records: [] }) } });
    expect(runtime.filtering("people")).toEqual([]);
    Object.assign(runtime.state, { q: "zed", week: "next" });
    expect(runtime.filtering("people")).toEqual(["q", "week"]);
    runtime.clearFilters("people");
    expect([runtime.state.q, runtime.state.week, runtime.filtering("people")]).toEqual(["", "this", []]);
  });
});

/** A screen's runtime as the parts read it, with no rows; `narrowed` the screen values its query reads that are set. */
function emptyRuntime(narrowed = []) {
  return reactive({
    data: { all: [] },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: 0, capped: false } },
    dialogs: {},
    state: {},
    screen: { data: { all: { from: "contacts" } }, content: [] },
    busy: { value: false },
    run: vi.fn(),
    clearFilters: vi.fn(),
    filtering: () => narrowed,
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting) => setting
  });
}
const render = async (component, props, runtime) => (await rendered(component, props, undefined, { clientWidth: 390, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } })).html;
const table = { type: "table", rows: "=data.all", columns: [{ label: "Name", value: "=row.name" }, { label: "Email", value: "=row.email" }] };
const list = { type: "list", rows: "=data.all", title: "=row.name" };

describe("an empty list or table", () => {
  it("says nothing matches, with Clear filters, when the screen's search or filters narrowed it", async () => {
    for (const [component, node] of [[AppNode, table], [AppList, list]]) {
      const html = await render(component, { node, path: "content/1" }, emptyRuntime(["q"]));
      expect(html).toContain("Nothing matches these filters.");
      expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Clear filters/u);
    }
  });

  it("says its own first-use words, with nothing to clear, when nothing narrowed it", async () => {
    for (const [component, node] of [[AppNode, { ...table, empty: "No contacts yet." }], [AppList, { ...list, empty: "No contacts yet." }]]) {
      const html = await render(component, { node, path: "content/1" }, emptyRuntime());
      expect(html).toContain("No contacts yet.");
      expect(html).not.toContain("Clear filters");
    }
  });

  it("puts a table's empty state under the table, not in a cell its columns scroll", async () => {
    const html = await render(AppNode, { node: table, path: "content/1" }, emptyRuntime());
    const [inTable, after] = html.split("</table>");
    expect(inTable).not.toContain("app-empty");
    expect(after).toContain("app-empty");
  });
});

describe("a toolbar row of a search box, a filter and a button", () => {
  it("lays its fields out as a wrapping toolbar, each kept at a width it can be read at", async () => {
    const row = { type: "row", content: [{ type: "input", icon: "search", label: "Search", bind: "state.q" }, { type: "input", label: "Tag", bind: "state.tag" }, { type: "button", label: "New contact", do: [] }] };
    const html = (await render(AppNode, { node: row, path: "content/0" }, emptyRuntime())).replace(/<!--[^]*?-->/gu, "");
    // The row wraps, and its search box and field are the row's own parts, which its rules below size.
    expect(/<div class="([^"]*\bapp-row\b[^"]*)"/u.exec(html)?.[1].split(" ")).toEqual(expect.arrayContaining(["app-row", "flex-wrap"]));
    const parts = [...html.matchAll(/<div class="app-node[^"]*"[^>]*data-app-type="input"[^>]*><div [^>]*class="([^"]*)"/gu)].map(([, classes]) => classes.split(" ").find((name) => /^app-(search-bar|input)$/u.test(name)));
    expect(parts).toEqual(["app-search-bar", "app-input"]);
    // What the client tests can't draw, read from AppNode.vue's styles: a search box at least 280px wide and a field 160px,
    // each growing into the line.
    const { readFileSync } = await import("node:fs");
    const { parse } = await import("@vue/compiler-sfc");
    const css = parse(readFileSync(new URL("../../src/components/apps/AppNode.vue", import.meta.url), "utf8")).descriptor.styles.map((style) => style.content).join("\n");
    const rule = (selector) => /\{([^}]*)\}/u.exec(css.slice(css.indexOf(`${selector} {`)))?.[1].replace(/\s+/gu, " ").trim();
    expect([rule(".app-row > .app-node > .app-search-bar"), rule(".app-row > .app-node > :is(.app-input, .app-quick-add)")]).toEqual(["flex: 1 1 280px;", "flex: 1 1 160px; min-width: 160px;"]);
  });
});

// Contacts' People list finds people through its own `where`, which reads the screen's search box and its Everyone or
// Only mine choice (a segmented part): a search with no match is "nothing matches", with Clear filters, never the first
// use's "No one yet".
describe("Contacts' People, a list whose own where reads the screen's search and Only mine", () => {
  async function people() {
    const { readFile } = await import("node:fs/promises");
    const { expandApp } = await import("../../packages/apps/src/shared/library.js");
    const template = JSON.parse(await readFile(new URL("../../packages/apps/templates/contacts.json", import.meta.url), "utf8"));
    const screen = expandApp(template.definition, [{ key: "contacts", fields: [{ key: "name", type: "text" }] }]).screens.people;
    const runtime = createScreenRuntime({ slug: "contacts", version: "live", tables: [], screen, screenKey: "people", params: {}, onEffects: () => {}, onError: () => {}, api: { query: async () => ({ records: [] }) } });
    const node = screen.content.find((part) => part.type === "list" && runtime.referenced(part.rows) && screen.data[runtime.referenced(part.rows)].where?.includes("state.search"));
    return { runtime, node, query: runtime.referenced(node.rows) };
  }

  it("says nothing matches a search that finds no one, with Clear filters, which empties the search", async () => {
    const { runtime, node, query } = await people();
    runtime.state.search = "zed";
    expect(emptyOf(runtime, query, node.empty)).toEqual({ icon: "$searchOff", text: "Nothing matches these filters.", clear: true });
    runtime.clearFilters(query);
    expect(runtime.state.search).toBe("");
  });

  it("says nothing matches Only mine with none of the person's own, and Clear filters shows everyone again", async () => {
    const { runtime, node, query } = await people();
    runtime.state.mine = "mine";
    expect(emptyOf(runtime, query, node.empty).text).toBe("Nothing matches these filters.");
    runtime.clearFilters(query);
    expect(runtime.state.mine).toBe("everyone");
  });

  // Since the Quality pass (f10c3193), Contacts' first use also points to linking an address book.
  it("says its first-use words when nothing narrows it", async () => {
    const { runtime, node, query } = await people();
    expect(emptyOf(runtime, query, node.empty)).toEqual({ icon: "$inbox", text: "No one yet: add the people you know, or bring them in from Google, Outlook or CardDAV in Address books." });
  });
});
