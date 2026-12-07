import { readFileSync } from "node:fs";
import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { parse } from "@vue/compiler-sfc";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppChips from "../../src/components/apps/AppChips.vue";

// An app's choices, options and list items wrap, never truncate (D-279; the owner on a phone, 7 Dec 2026: a Study quiz's
// answer read "B Right Speech, Right Action and Right Live…"). Vuetify draws a list item's title on one line ending in an
// ellipsis, its supporting text clamped to the item's lines, a chip on one line and a select's options as list items, all
// in its own CSS layer, so the app's parts say otherwise in plain rules, which win over any layer: the words take as many
// lines as they need and every one of them shows. A browser measures the same on a phone and a computer
// (tests/e2e/app-choices-wrap.spec.ts).

const ANSWER = "Right Speech, Right Action and Right Livelihood, the three parts of the Noble Eightfold Path that make up decent conduct";
const WHY = "Speech, action and livelihood are what the path asks of how you live with others, before the training of the mind begins";

function screenRuntime(rows) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content: [], data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    browse: vi.fn(),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      if (typeof setting !== "string" || !setting.startsWith("=")) return setting;
      const key = /^=row\.(\w+)$/u.exec(setting)?.[1];
      return key ? scope.values?.row?.[key] : setting.slice(1);
    }
  });
}
async function render(component, props, rows) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.provide(APP_SCREEN_KEY, screenRuntime(rows));
  const options = createMaterialVuetifyOptions(theme);
  app.use(createVuetify({ ...options, ssr: { clientWidth: 390, clientHeight: 844 } }));
  return renderToString(app);
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const styleOf = (file) => parse(readFileSync(new URL(`../../src/components/apps/${file}`, import.meta.url), "utf8")).descriptor.styles.map((style) => style.content).join("\n");
const declarations = (body) => Object.fromEntries(body.split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name, value]) => name && value).map(([name, ...value]) => [name, value.join(":")]));
// The declarations of the rule whose selector list is exactly `selector`, whitespace aside.
function rule(css, selector) {
  const wanted = selector.replace(/\s+/gu, " ").trim();
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (selectors.replace(/\s+/gu, " ").trim() === wanted) return declarations(body);
  }
  return null;
}
// What a component's own rules give an element of `className`, in source order, the later winning: every rule with a
// selector ending at that class, whatever comes before it (an item's line count, :deep()), states such as :hover aside.
function cascade(css, className) {
  const ends = new RegExp(`\\.${className}(?:\\))?$`, "u");
  const merged = {};
  for (const [, selectors, body] of css.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (selectors.split(",").some((selector) => ends.test(selector.trim()))) Object.assign(merged, declarations(body));
  }
  return merged;
}
// Words that wrap and are never cut: Vuetify's nowrap, ellipsis and line clamp each said otherwise, and a word longer
// than the line (a link, a long name) broken rather than clipped by the item's hidden overflow.
const WRAPS = { "white-space": "normal", "text-overflow": "clip", "-webkit-line-clamp": "unset", "line-clamp": "none", "overflow-wrap": "anywhere" };
const wraps = (declared) => Object.fromEntries(Object.keys(WRAPS).map((name) => [name, declared[name]]));

describe("an app's list items", () => {
  const quiz = { type: "list", rows: "=data.all", title: "=row.text", supporting: "=row.why", overline: "=row.letter", leading: { avatar: "=row.letter" } };

  it("show a 120-character title and its supporting text whole", async () => {
    expect(ANSWER).toHaveLength(120);
    const html = await render(AppList, { node: quiz, path: "content/3" }, [{ id: "b", letter: "B", text: ANSWER, why: WHY }]);
    expect(text(html)).toBe(`B B ${ANSWER} ${WHY}`);
  });

  it("wrap their title, overline, supporting text and life words, never ending in an ellipsis", () => {
    const css = styleOf("AppList.vue");
    // A life indicator's words are the supporting line with a class of its own (D-171), so both classes' rules reach it.
    const parts = { title: ["app-list__title"], overline: ["app-list__overline"], supporting: ["app-list__supporting"], life: ["app-list__supporting", "app-list__supporting--life"] };
    for (const [part, classes] of Object.entries(parts)) {
      expect(wraps(Object.assign({}, ...classes.map((className) => cascade(css, className)))), part).toEqual(WRAPS);
    }
  });

  it("keep a short trailing figure beside the words, wrapping rather than cut when it is long", () => {
    expect(rule(styleOf("AppList.vue"), ".app-list__trailing-text")).toEqual({ "max-inline-size": "12em", "text-align": "end", ...WRAPS });
  });

  // The leading badge stays beside the first line however many lines the words take: a one-line item's leading part, its
  // trailing part and its words sit at the top of the item, the words 8px down, so the first line's middle is the 40px
  // badge's; drawn on one line the item is as it was, 56px with everything centred.
  it("line their leading badge and trailing part up with the first line of words", () => {
    const css = styleOf("AppList.vue");
    expect(rule(css, ".app-list__item.v-list-item--one-line :deep(.v-list-item__prepend), .app-list__item.v-list-item--one-line :deep(.v-list-item__append)")).toEqual({ "align-self": "start", "min-height": "40px" });
    expect(rule(css, ".app-list__item.v-list-item--one-line :deep(.v-list-item__content)")).toEqual({ "align-self": "start", "padding-block": "8px" });
    // A two-line item keeps its centred look on two lines: the badge in the top 48px, where the two lines are.
    expect(rule(css, ".app-list__item.v-list-item--two-line :deep(.v-list-item__prepend), .app-list__item.v-list-item--two-line :deep(.v-list-item__append)")).toEqual({ "align-self": "start", "min-height": "48px" });
  });
});

describe("an app's menus, choices and fields", () => {
  // A choice field's options, a link's picks, a board card's Move and a list's ⋮ menu open over the page in the app's
  // theme (D-168): one rule in the app's theme reaches them all, and the chosen option in its field.
  it("wrap a menu's options and a field's chosen option, in the app and in its overlays", () => {
    expect(rule(styleOf("AppTheme.vue"), ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) :is(.v-list-item-title, .v-list-item-subtitle, .v-select__selection-text)')).toEqual(WRAPS);
  });
});

describe("an app's chips", () => {
  const chips = { type: "chips", rows: "=data.all", label: "=row.text", selected: "=row.picked", do: [{ notify: "Picked" }] };

  it("show a 120-character label whole", async () => {
    const html = await render(AppChips, { node: chips, path: "content/0" }, [{ id: "b", text: ANSWER, picked: false }]);
    expect(text(html)).toBe(ANSWER);
  });

  // A chip is 32px on one line; a long one grows a line at a time, its words starting where they would, never cut.
  it("wrap a long label onto more lines, the chip growing from its 32px", () => {
    expect(rule(styleOf("AppChips.vue"), ".app-chips__chip")).toEqual({ height: "auto", "min-height": "32px", "padding-block": "6px", ...WRAPS });
  });
});

describe("the Builder's guidance", () => {
  // What the platform can't make wrap: a tab, a button, a navigation label, a screen's title, a chip's status and a
  // table's cells stay on one line, so the Builder keeps them short and puts long words where they wrap.
  it("says where long words wrap and what stays on one line", () => {
    const skill = readFileSync(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
    expect(skill).toContain("- Long words: a list item's lines, a form's choices and the options in its menus, and filter chips wrap onto as many lines as they need and are never cut short, so a quiz's answer or a long name goes there whole. A tab's title, a button's label, a navigation label, a screen's title, a status chip and a table's cells stay on one line, where a long one is cut short or scrolls out of sight: keep each to a few words (a tab or a button one to three), never a sentence.");
  });
});
