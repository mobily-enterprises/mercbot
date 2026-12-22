import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { VIcon } from "vuetify/components/VIcon";
import { DEFAULT_THEME } from "../../packages/apps/src/shared/theme/index.js";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import AppList from "../../src/components/apps/AppList.vue";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";
import { namedColour } from "../../src/components/apps/appColours.js";
import { rendered } from "./ssrRendered.js";

// A choice field's values carry their own look (D-334): a list row's chip of "=row.status" draws its value's tone, colour
// and icon with no tone formula on the part, and an avatar coloured by "=row.status" its value's colour; a part's own
// tone still wins, and a field saved before looks draws as it did.
const ROWS = [
  { id: "1", name: "Fix the tap", status: "Done" },
  { id: "2", name: "Paint the door", status: "Waiting" },
  { id: "3", name: "Mow the lawn", status: "To do" }
];
const LOOKS = { Done: { tone: "success" }, Waiting: { colour: "orange", icon: "hourglass" } };
const jobs = (looks) => ({ key: "jobs", fields: [{ key: "name", type: "text", options: {} }, { key: "status", type: "choice", options: { choices: ["To do", "Waiting", "Done"], ...(looks ? { looks } : {}) } }] });
const runtime = (table) => reactive({
  data: { jobs: ROWS },
  loading: new Set(),
  attention: {},
  lists: {},
  dialogs: {},
  state: {},
  screen: { data: { jobs: { from: "jobs" } }, content: [] },
  busy: { value: false },
  showsPictures: true,
  run: vi.fn(async () => ({ effects: [] })),
  showMore: vi.fn(),
  referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
  queryTable: () => table,
  rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table }),
  evaluate: (setting, scope = {}) => (typeof setting === "string" && setting.startsWith("=") ? scope.values?.row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]] : setting)
});
/** The list part `node` over the jobs table `table`, drawn in an app's theme on a wide window. */
async function listHtml(node, table) {
  const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
  app.provide(APP_SCREEN_KEY, runtime(table));
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
  return renderToString(app);
}
/** Each row of a list of jobs ending in a chip `chip`, over a table whose status has `looks`. */
async function rows(looks, chip = { value: "=row.status" }) {
  const node = { type: "list", rows: "=data.jobs", title: "=row.name", trailing: { chip }, empty: "No jobs." };
  return (await listHtml(node, jobs(looks))).split('class="v-list-item ').slice(1);
}
/** A row's chip: from its opening tag to the end of the row's actions. */
const chipOf = (row) => row.slice(row.indexOf('<span class="v-chip'), row.indexOf("</span>", row.lastIndexOf("v-chip__content")));
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
const glyph = async (name) => drawings((await rendered(VIcon, { icon: ICON_PATHS[name] })).html);

describe("a row's chip of a choice field", () => {
  it("draws its value's tone, with the tone's icon, with no tone formula", async () => {
    const [done] = await rows(LOOKS);
    expect(chipOf(done)).toContain("text-success");
    expect(drawings(chipOf(done))).toEqual(await glyph("check"));
  });

  it("fills a value's colour with its tonal pair, and draws its own icon", async () => {
    const [, waiting] = await rows(LOOKS);
    const { container, on } = namedColour("orange", false);
    expect(chipOf(waiting)).toContain(`background:${container};color:${on};`);
    expect(drawings(chipOf(waiting))).toEqual(await glyph("hourglass"));
  });

  it("is a neutral chip for a value with no look", async () => {
    const [, , todo] = await rows(LOOKS);
    expect(chipOf(todo)).not.toMatch(/text-(success|warning|error)|background:/u);
    expect(drawings(chipOf(todo))).toEqual([]);
  });

  it("takes the part's own tone over its value's", async () => {
    const [done] = await rows(LOOKS, { value: "=row.status", tone: "danger" });
    expect(chipOf(done)).toContain("text-error");
    expect(chipOf(done)).not.toContain("text-success");
  });

  it("draws as it did on a field saved before looks", async () => {
    const [done, waiting] = await rows(undefined);
    expect([chipOf(done), chipOf(waiting)].some((chip) => /text-success|background:/u.test(chip))).toBe(false);
  });
});

describe("an avatar coloured by a choice field", () => {
  it("is filled with its value's colour", async () => {
    const node = { type: "list", rows: "=data.jobs", title: "=row.name", colour: "=row.status", leading: { avatar: "=row.name" }, empty: "No jobs." };
    const html = await listHtml(node, jobs(LOOKS));
    const { container, on } = namedColour("orange", false);
    expect(html.split(`background:${container};color:${on};`).length - 1).toBe(1);
  });
});
