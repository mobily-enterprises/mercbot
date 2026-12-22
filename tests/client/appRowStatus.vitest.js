import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { VIcon } from "vuetify/components/VIcon";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppCards from "../../src/components/apps/AppCards.vue";
import AppGallery from "../../src/components/apps/AppGallery.vue";
import AppBoard from "../../src/components/apps/AppBoard.vue";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";
import { NEUTRAL_DOT } from "../../src/components/apps/appColours.js";
import { rendered } from "./ssrRendered.js";

// A row's status at a glance (D-334): a list item's leading icon may be a formula of its row, toned by another, and a name
// the platform has no icon for draws a neutral dot; cards, a gallery's tiles and a board's cards show a status chip, as a
// list's row does, a choice field's chip in its value's own look. A list saved before keeps its one plain icon.
const ROWS = [
  { id: "1", name: "Fix the tap", done: true, status: "Done", mark: "check" },
  { id: "2", name: "Paint the door", done: false, status: "To do", mark: "unicorn" }
];
const JOBS = {
  key: "jobs",
  fields: [
    { key: "name", type: "text", options: {} },
    { key: "done", type: "yesno", options: {} },
    { key: "status", type: "choice", options: { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } } },
    { key: "mark", type: "text", options: {} }
  ]
};
// The formulas these parts use, worked out as the screen's runtime would.
const FORMULAS = {
  '=row.done ? "check" : "clock"': (row) => (row.done ? "check" : "clock"),
  '=row.done ? "success" : "warning"': (row) => (row.done ? "success" : "warning")
};
const runtime = () => reactive({
  data: { jobs: ROWS },
  loading: new Set(),
  attention: {},
  lists: { jobs: { page: 1, sort: "", search: "", total: ROWS.length, capped: false } },
  dialogs: {},
  state: {},
  moves: false,
  screen: { data: { jobs: { from: "jobs" } }, content: [] },
  busy: { value: false },
  showsPictures: true,
  run: vi.fn(async () => ({ effects: [] })),
  showMore: vi.fn(),
  filtering: () => [],
  referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
  queryTable: () => JOBS,
  rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: JOBS }),
  evaluate: (setting, scope = {}) => {
    const row = scope.values?.row;
    if (FORMULAS[setting]) return FORMULAS[setting](row);
    return typeof setting === "string" && setting.startsWith("=") ? row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]] : setting;
  }
});
const draw = async (component, node) => (await rendered(component, { node, path: "content/0" }, () => {}, { clientWidth: 1400, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime() }, quiet: true })).html;
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
const glyph = async (icon) => drawings((await rendered(VIcon, { icon })).html);
const list = (leading) => ({ type: "list", rows: "=data.jobs", title: "=row.name", leading, empty: "No jobs." });
/** Each row of a list, from its item's opening tag. */
const rowsOf = (html) => html.split('class="v-list-item ').slice(1);
/** A row's leading icon: its prepend slot. */
const leadingOf = (row) => row.slice(row.indexOf("v-list-item__prepend"), row.indexOf("v-list-item__content"));
/** Each chip drawn, from its opening tag to its words' end. */
const chipsOf = (html) => html.split(/<span class="v-chip(?=[ "])/u).slice(1).map((chip) => chip.slice(0, chip.indexOf("</span>", chip.indexOf("v-chip__content"))));

describe("a list's leading icon worked out from its row", () => {
  it("draws each row's own icon", async () => {
    const [done, waiting] = rowsOf(await draw(AppList, list({ icon: '=row.done ? "check" : "clock"' })));
    expect(drawings(leadingOf(done))).toEqual(await glyph(ICON_PATHS.check));
    expect(drawings(leadingOf(waiting))).toEqual(await glyph(ICON_PATHS.clock));
  });

  it("colours each row's icon by its tone", async () => {
    const [done, waiting] = rowsOf(await draw(AppList, list({ icon: '=row.done ? "check" : "clock"', tone: '=row.done ? "success" : "warning"' })));
    expect([leadingOf(done).includes("text-success"), leadingOf(waiting).includes("text-warning")]).toEqual([true, true]);
  });

  it("draws the neutral dot for a name the platform has no icon for", async () => {
    const [, unknown] = rowsOf(await draw(AppList, list({ icon: "=row.mark" })));
    const dot = await glyph(NEUTRAL_DOT);
    expect([dot.length, drawings(leadingOf(unknown))]).toEqual([1, dot]);
    expect(leadingOf(unknown)).toContain("text-on-surface-variant");
  });

  it("draws a list's one plain icon on every row, as a list saved before tones", async () => {
    const rows = rowsOf(await draw(AppList, list({ icon: "box" })));
    const box = await glyph(ICON_PATHS.box);
    expect(rows.map((row) => drawings(leadingOf(row)))).toEqual([box, box]);
    expect(rows.every((row) => leadingOf(row).includes("text-on-surface-variant"))).toBe(true);
  });
});

describe("a status chip on cards, tiles and a board's cards", () => {
  const chip = { value: "=row.status" };

  it("shows on each card, a choice's in its value's own look", async () => {
    const [done, todo] = chipsOf(await draw(AppCards, { type: "cards", rows: "=data.jobs", title: "=row.name", chip, empty: "No jobs." }));
    expect([done.includes(">Done"), done.includes("text-success"), todo.includes(">To do"), /text-(success|warning|error)/u.test(todo)]).toEqual([true, true, true, false]);
  });

  it("takes the part's own tone over its value's", async () => {
    const [done] = chipsOf(await draw(AppCards, { type: "cards", rows: "=data.jobs", title: "=row.name", chip: { ...chip, tone: "danger" }, empty: "No jobs." }));
    expect([done.includes("text-error"), done.includes("text-success")]).toEqual([true, false]);
  });

  it("shows on each tile of a gallery", async () => {
    const chips = chipsOf(await draw(AppGallery, { type: "gallery", rows: "=data.jobs", title: "=row.name", image: "=row.photo", chip, empty: "No jobs." }));
    expect(chips.map((drawn) => [drawn.includes(">Done"), drawn.includes(">To do")])).toEqual([[true, false], [false, true]]);
  });

  it("shows on each card of a board", async () => {
    const chips = chipsOf(await draw(AppBoard, { type: "board", rows: "=data.jobs", groupBy: "done", title: "=row.name", chip: { value: '=row.done ? "check" : "clock"', tone: '=row.done ? "success" : "warning"' } }));
    expect(chips.map((drawn) => [/>\s*check/u.test(drawn), drawn.includes("text-success")])).toEqual([[true, true], [false, false]]);
  });

  it("isn't drawn on cards that give none, as cards saved before chips", async () => {
    expect(chipsOf(await draw(AppCards, { type: "cards", rows: "=data.jobs", title: "=row.name", empty: "No jobs." }))).toEqual([]);
  });
});
