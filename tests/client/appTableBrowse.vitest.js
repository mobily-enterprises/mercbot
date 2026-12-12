import { describe, expect, it } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import { elements, wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// A table of a list query browses it (AppNode.vue): a column that shows one stored field sorts by it, ascending, then
// descending, then the screen's own order again, its header saying which (aria-sort); past a page of 100 rows it pages,
// saying which rows it shows; and when its own search finds nothing it says so and offers to clear it. The screen's
// runtime is a stand-in that keeps each browse asked of it and answers as the real one does, by changing its list.
const PEOPLE = {
  id: "t1",
  key: "people",
  label: "People",
  fields: [
    { key: "f_name", label: "Name", type: "text", options: {} },
    { key: "f_score", label: "Score", type: "number", options: {} },
    { key: "f_initials", label: "Initials", type: "text", options: { formula: "left(f_name, 1)" } }
  ]
};
const TABLE = {
  type: "table",
  rows: "=data.people",
  search: "Search people",
  columns: [{ label: "Name", value: "=row.f_name" }, { label: "Score", value: "=row.f_score" }, { label: "Initials", value: "=row.f_initials" }]
};

function screenRuntime({ rows = [{ id: "1", f_name: "Ann", f_score: 3, f_initials: "A" }], list = {} } = {}) {
  const browsed = [];
  const runtime = {
    data: { people: rows },
    loading: new Set(),
    attention: {},
    refusals: {},
    lists: { people: { page: 1, sort: "", search: "", total: rows.length, capped: false, ...list } },
    dialogs: {},
    state: {},
    screen: { data: { people: { from: "people" } } },
    busy: { value: false },
    browse: (name, change) => {
      browsed.push([name, change]);
      Object.assign(runtime.lists[name], change);
    },
    filtering: () => [],
    clearFilters: () => {},
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => PEOPLE,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: PEOPLE }),
    evaluate: (setting, scope) => (/^=row\.(\w+)$/u.test(String(setting)) ? scope?.record?.[/^=row\.(\w+)$/u.exec(setting)[1]] : setting)
  };
  return { runtime, browsed };
}

const draw = (runtime) => renderedWithPresses(AppNode, { node: TABLE, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime } });
const headers = (html) => elements(html, /^<th\b/u).map((header) => header["aria-sort"] ?? null);

describe("a table's sorting", () => {
  it("a stored field's header sorts ascending, then descending, then back to the screen's own order", async () => {
    const { runtime, browsed } = screenRuntime();
    const sortScore = async () => (await draw(runtime)).setup.sortBy(TABLE.columns[1]);
    await sortScore();
    await sortScore();
    await sortScore();
    expect(browsed).toEqual([["people", { sort: "f_score" }], ["people", { sort: "-f_score" }], ["people", { sort: "" }]]);
  });

  it("the sorted column's header says ascending, then descending, and the others say nothing", async () => {
    const { runtime } = screenRuntime();
    expect(headers((await draw(runtime)).html)).toEqual([null, null, null]);
    runtime.lists.people.sort = "f_score";
    expect(headers((await draw(runtime)).html)).toEqual([null, "ascending", null]);
    runtime.lists.people.sort = "-f_score";
    expect(headers((await draw(runtime)).html)).toEqual([null, "descending", null]);
  });

  it("a calculated column that isn't a number or an amount has no sort button", async () => {
    const { runtime } = screenRuntime();
    expect(wordsIn((await draw(runtime)).html, /class="app-sort"/u)).toEqual(["Name", "Score"]);
  });
});

describe("a table's pages", () => {
  it("past 100 rows it says which rows it shows", async () => {
    const { runtime } = screenRuntime({ list: { total: 250 } });
    expect(wordsIn((await draw(runtime)).html, /class="text-on-surface-variant"/u)).toEqual(["1–100 of 250"]);
  });

  it("on the first page Previous is unavailable and Next is not", async () => {
    const { runtime } = screenRuntime({ list: { total: 250 } });
    const { html } = await draw(runtime);
    expect(elements(html, /aria-label="(Previous|Next) page"/u).map((button) => [button["aria-label"], "disabled" in button])).toEqual([["Previous page", true], ["Next page", false]]);
  });

  it("on the last page Next is unavailable and the range ends at the total", async () => {
    const { runtime } = screenRuntime({ list: { total: 250, page: 3 } });
    const { html } = await draw(runtime);
    expect(wordsIn(html, /class="text-on-surface-variant"/u)).toEqual(["201–250 of 250"]);
    expect(elements(html, /aria-label="(Previous|Next) page"/u).map((button) => [button["aria-label"], "disabled" in button])).toEqual([["Previous page", false], ["Next page", true]]);
  });

  it("Next page browses the next page and Previous page the one before", async () => {
    const { runtime, browsed } = screenRuntime({ list: { total: 250, page: 2 } });
    pressOf((await draw(runtime)).drawn, "VBtn", "Next page")();
    runtime.lists.people.page = 2;
    pressOf((await draw(runtime)).drawn, "VBtn", "Previous page")();
    expect(browsed).toEqual([["people", { page: 3 }], ["people", { page: 1 }]]);
  });

  it("a table of 100 rows or fewer shows no pages", async () => {
    const { runtime } = screenRuntime({ list: { total: 100 } });
    const { html } = await draw(runtime);
    expect(elements(html, /aria-label="(Previous|Next) page"/u)).toEqual([]);
  });
});

describe("a table whose own search found nothing", () => {
  it("says nothing matches that search, with Clear search", async () => {
    const { runtime } = screenRuntime({ rows: [], list: { search: "zz" } });
    expect(wordsIn((await draw(runtime)).html, /role="status"/u)).toEqual(["Nothing matches that search. Clear search"]);
  });

  it("Clear search browses the list with no search", async () => {
    const { runtime, browsed } = screenRuntime({ rows: [], list: { search: "zz" } });
    pressOf((await draw(runtime)).drawn, "VBtn", "Clear search")();
    expect(browsed).toEqual([["people", { search: "" }]]);
  });
});
