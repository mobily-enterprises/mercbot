import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { VIcon } from "vuetify/components/VIcon";
import { Hct, argbFromHex } from "@material/material-color-utilities";
import { DEFAULT_THEME } from "../../packages/apps/src/shared/theme/index.js";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import AppList from "../../src/components/apps/AppList.vue";
import { ICON_PATHS } from "../../src/components/apps/appRuntime.js";
import { COLOUR_NAMES, namedColour } from "../../src/components/apps/appColours.js";
import { rendered } from "./ssrRendered.js";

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
/** The list part `node` drawn in an app's theme on a wide window, on the screen `runtime()` makes with `changes` over it. */
async function listHtml(node, changes = {}) {
  const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
  app.provide(APP_SCREEN_KEY, Object.assign(runtime(), changes));
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
  return renderToString(app);
}
async function rows() {
  const node = { type: "list", rows: "=data.todos", title: "=row.name", trailing: { chip: { value: "=row.state", tone: "=row.tone" } }, empty: "None." };
  return (await listHtml(node)).split('class="v-list-item ').slice(1);
}
/** A row's chip: from its opening tag to the end of the row's actions. */
const chipOf = (row) => (row.includes('<span class="v-chip') ? row.slice(row.indexOf('<span class="v-chip'), row.indexOf("</span>", row.lastIndexOf("v-chip__content"))) : "");
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** The drawings (each svg path) in `html`. */
const drawings = (html) => [...html.matchAll(/<path d="([^"]+)"/gu)].map((match) => match[1]);
/** The drawing of one of the parts' icons (the path inside its svg), as it draws anywhere. */
const glyph = async (name) => drawings((await rendered(VIcon, { icon: ICON_PATHS[name] })).html);

describe("a list row's status chip", () => {
  it("says the row's words in its tone's colour", async () => {
    const [late, today] = await rows();
    expect(words(chipOf(late))).toBe("Overdue");
    expect(chipOf(late)).toContain("text-error");
    expect(words(chipOf(today))).toBe("Today");
    expect(chipOf(today)).toContain("text-warning");
  });

  it("shows its tone's icon: the alert for danger, the clock for warning", async () => {
    const [late, today] = await rows();
    expect([drawings(chipOf(late)), drawings(chipOf(today))]).toEqual([await glyph("alert"), await glyph("clock")]);
  });

  it("is left out on a row whose words are empty", async () => {
    const [, , plain] = await rows();
    expect(chipOf(plain)).toBe("");
  });
});

describe("a named colour", () => {
  // Material 3's tonal pair in the colour's own hue (orange 55, purple 305): the container at tone 90 and its words at 10
  // in light, 30 and 90 in dark, whatever the name's case.
  it("is a tonal pair in its own hue, light and dark", () => {
    expect([false, true].map((dark) => [namedColour("Orange", dark), namedColour("purple", dark)])).toEqual([
      [{ container: "#ffdcc5", on: "#301400" }, { container: "#ecdcff", on: "#260a4b" }],
      [{ container: "#703700", on: "#ffdcc5" }, { container: "#533a79", on: "#ecdcff" }]
    ]);
  });

  // Readable on itself: for every colour a list may name, its words sit at tone 10 on a container at 90 in light, and at
  // 90 on 30 in dark, Material 3's tonal pair.
  it("is readable on itself for every colour a list may name, light and dark", () => {
    const tone = (hex) => Math.round(Hct.fromInt(argbFromHex(hex)).tone);
    const tones = COLOUR_NAMES.map((name) => [false, true].map((dark) => {
      const { container, on } = namedColour(name, dark);
      return [tone(container), tone(on)];
    }));
    expect(tones).toEqual(COLOUR_NAMES.map(() => [[90, 10], [30, 90]]));
  });

  it("is a pair for every colour a list may name", () => {
    expect(COLOUR_NAMES).toContain("orange");
    expect(COLOUR_NAMES.filter((name) => !namedColour(name, false) || !namedColour(name, true))).toEqual([]);
  });

  it("is none for a name it doesn't know", () => {
    expect(namedColour("chartreuse", false)).toBe(null);
  });

  // A record's words name no colour by an object's own names, which a person can type: the row still draws.
  it("is none for an object's own names", () => {
    expect(["constructor", "__proto__", "toString", "hasOwnProperty"].map((word) => namedColour(word, false))).toEqual([null, null, null, null]);
  });

  it("fills a row's chip and avatar in that colour", async () => {
    const node = { type: "list", rows: "=data.todos", title: "=row.name", colour: "=row.colour", leading: { avatar: "=row.name" }, trailing: { chip: { value: "=row.colour", tone: "=row.colour" } }, empty: "None." };
    const html = await listHtml(node, { data: { todos: [{ id: "1", name: "Warehouse", colour: "Orange" }] } });
    const { container, on } = namedColour("Orange", false);
    const filled = `background:${container};color:${on};`;
    expect(html.split(filled).length - 1).toBe(2);
  });
});

describe("a row's line with nothing in it", () => {
  it("is left out, never a dash", async () => {
    const node = { type: "list", rows: "=data.todos", title: "=row.name", supporting: "=row.state", empty: "None." };
    const items = (await listHtml(node)).split('class="v-list-item ').slice(1);
    expect(items[0]).toContain("v-list-item-subtitle");
    expect(items[2]).not.toContain("v-list-item-subtitle");
    expect(words(items[2])).not.toContain("—");
  });
});

describe("a row's picture field with no picture", () => {
  it("shows the first letter of the row's title, never an empty circle", async () => {
    const node = { type: "list", rows: "=data.todos", title: "=row.name", leading: { avatar: "=row.photo" }, empty: "None." };
    const table = { fields: [{ key: "name", type: "text" }, { key: "photo", type: "image" }] };
    const avatar = (await listHtml(node, {
      data: { todos: [{ id: "1", name: "Biscuit", photo: null }] },
      rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table })
    })).split('class="v-avatar')[1];
    expect(avatar.slice(0, avatar.indexOf("</div>"))).toMatch(/>\s*B\s*</u);
  });
});
