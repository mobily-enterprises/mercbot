import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { DEFAULT_THEME } from "../../packages/apps/src/shared/theme/index.js";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import AppList from "../../src/components/apps/AppList.vue";

// A list row's status in colour (D-177, amended): a trailing tonal chip, its words from the row and its tone from a
// formula of the row, with the tone's icon, so a late to-do reads red and a done one green, never by colour alone.
const ROWS = [
  { id: "1", name: "Call Ana", state: "Overdue", tone: "danger" },
  { id: "2", name: "Book the room", state: "Today", tone: "warning" },
  { id: "3", name: "Order boxes", state: "", tone: "neutral" }
];
const runtime = () => reactive({
  data: { todos: ROWS },
  loading: new Set(),
  attention: {},
  lists: {},
  dialogs: {},
  state: {},
  screen: { data: { todos: { from: "todos" } }, content: [] },
  busy: { value: false },
  showsPictures: true,
  run: vi.fn(async () => ({ effects: [] })),
  showMore: vi.fn(),
  referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
  queryTable: () => null,
  rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: null }),
  evaluate: (setting, scope = {}) => (typeof setting === "string" && setting.startsWith("=") ? scope.values?.row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]] : setting)
});
async function rows() {
  const node = { type: "list", rows: "=data.todos", title: "=row.name", trailing: { chip: { value: "=row.state", tone: "=row.tone" } }, empty: "None." };
  const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
  app.provide(APP_SCREEN_KEY, runtime());
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
  return (await renderToString(app)).split('class="v-list-item ').slice(1);
}
/** A row's chip: from its opening tag to the end of the row's actions. */
const chipOf = (row) => (row.includes('<span class="v-chip') ? row.slice(row.indexOf('<span class="v-chip'), row.indexOf("</span>", row.lastIndexOf("v-chip__content"))) : "");
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

describe("a list row's status chip", () => {
  it("says the row's words in its tone's colour, with the tone's icon", async () => {
    const [late, today] = await rows();
    expect(words(chipOf(late))).toBe("Overdue");
    expect(chipOf(late)).toContain("text-error");
    expect(chipOf(late)).toContain("<svg");
    expect(words(chipOf(today))).toBe("Today");
    expect(chipOf(today)).toContain("text-warning");
  });

  it("is left out on a row whose words are empty", async () => {
    const [, , plain] = await rows();
    expect(chipOf(plain)).toBe("");
  });
});

describe("a named colour", () => {
  it("is a tonal pair in its own hue, light and dark, readable on itself; an unknown name is none", async () => {
    const { namedColour, COLOUR_NAMES } = await import("../../src/components/apps/appColours.js");
    const { Hct, argbFromHex } = await import("@material/material-color-utilities");
    const hueOf = (hex) => Hct.fromInt(argbFromHex(hex)).hue;
    for (const dark of [false, true]) {
      const orange = namedColour("Orange", dark);
      expect(Math.abs(hueOf(orange.container) - 55)).toBeLessThan(12);
      expect(Math.abs(hueOf(namedColour("purple", dark).container) - 305)).toBeLessThan(12);
      const tone = (hex) => Hct.fromInt(argbFromHex(hex)).tone;
      expect(Math.abs(tone(orange.container) - tone(orange.on))).toBeGreaterThan(55);
    }
    expect(namedColour("chartreuse", false)).toBe(null);
    // A record's words name no colour by an object's own names, which a person can type: the row still draws.
    for (const word of ["constructor", "__proto__", "toString", "hasOwnProperty"]) expect(namedColour(word, false)).toBe(null);
    expect(COLOUR_NAMES).toContain("orange");
  });

  it("fills a row's chip and avatar in that colour", async () => {
    const { namedColour } = await import("../../src/components/apps/appColours.js");
    const node = { type: "list", rows: "=data.todos", title: "=row.name", colour: "=row.colour", leading: { avatar: "=row.name" }, trailing: { chip: { value: "=row.colour", tone: "=row.colour" } }, empty: "None." };
    const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
    app.provide(APP_SCREEN_KEY, Object.assign(runtime(), { data: { todos: [{ id: "1", name: "Warehouse", colour: "Orange" }] } }));
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
    const html = await renderToString(app);
    const { container, on } = namedColour("Orange", false);
    const filled = `background:${container};color:${on};`;
    expect(html.split(filled).length - 1).toBe(2);
  });
});

describe("a row's line with nothing in it", () => {
  it("is left out, never a dash", async () => {
    const node = { type: "list", rows: "=data.todos", title: "=row.name", supporting: "=row.state", empty: "None." };
    const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
    app.provide(APP_SCREEN_KEY, runtime());
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
    const items = (await renderToString(app)).split('class="v-list-item ').slice(1);
    expect(items[0]).toContain("v-list-item-subtitle");
    expect(items[2]).not.toContain("v-list-item-subtitle");
    expect(words(items[2])).not.toContain("—");
  });
});

describe("a row's picture field with no picture", () => {
  it("shows the first letter of the row's title, never an empty circle", async () => {
    const node = { type: "list", rows: "=data.todos", title: "=row.name", leading: { avatar: "=row.photo" }, empty: "None." };
    const table = { fields: [{ key: "name", type: "text" }, { key: "photo", type: "image" }] };
    const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
    app.provide(APP_SCREEN_KEY, Object.assign(runtime(), {
      data: { todos: [{ id: "1", name: "Biscuit", photo: null }] },
      rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table })
    }));
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
    const avatar = (await renderToString(app)).split('class="v-avatar')[1];
    expect(avatar.slice(0, avatar.indexOf("</div>"))).toMatch(/>\s*B\s*</u);
  });
});
