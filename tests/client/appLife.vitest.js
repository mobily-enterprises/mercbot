import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { parse } from "@vue/compiler-sfc";
import { createSSRApp, h, nextTick, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SWATCHES } from "../../src/theme/palettes.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { DEFAULT_THEME, __testables } from "../../packages/apps/src/shared/theme/index.js";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import AppList from "../../src/components/apps/AppList.vue";
import { lifeLeft, lifeScale } from "../../src/components/apps/appLife.js";
import { lineCount, listEntries, rowMoves, undoWords } from "../../src/components/apps/appListItems.js";
import { bareMountChild } from "./bareMount.js";

// On the server a snackbar renders nothing: here it renders in place, as it does once open.
vi.mock("vuetify/components/VSnackbar", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VSnackbar: defineComponent({ name: "VSnackbar", inheritAttrs: false, setup: (_props, { slots, attrs }) => () => render("div", { class: ["v-snackbar", attrs.class] }, [slots.default?.(), slots.actions?.()]) }) };
});

// A list item's life indicator (D-171): its colour runs from green when fresh through amber to the scheme's own error red
// when none of its life is left, built from the app's scheme so it reads in light and dark, its words always beside it
// at WCAG AA, so colour is never the only cue.
const { contrast } = __testables;

function vuetifyFor(dark, width = 390) {
  const options = createMaterialVuetifyOptions(theme);
  return createVuetify({ ...options, theme: { ...options.theme, defaultTheme: dark ? "dark" : "light" }, ssr: { clientWidth: width, clientHeight: 800 } });
}
async function schemeOf(color, dark) {
  const vuetify = vuetifyFor(dark);
  const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color } }) });
  app.use(vuetify);
  await renderToString(app);
  return vuetify.theme.themes.value[`app-${dark ? "dark" : "light"}-${color.slice(1).toLowerCase()}-soft`].colors;
}

describe("the life indicator's colours", () => {
  // Colour follows the days left, which is what people read (D-171 amended): green 4 days or more, amber 2 or 3, the
  // scheme's error red on the last day and the day before, and past it a full error disc with an on-error "!". The arc
  // shows the share of its life left. So the same words are always the same colour, whatever the share used.
  it("follow the days left, so equal words are equal colours whatever the share of life used", async () => {
    const fresh = {};
    for (const color of ["#1C1C1C", "#0B7A5B", "#1E86FC"]) {
      for (const dark of [false, true]) {
        const colors = await schemeOf(color, dark);
        const scale = lifeScale(colors, dark);
        const shade = ({ color: words, ring, track, band }) => ({ words, ring, track, band });
        // "2 days left" of a 3-day life (most of it used), of a 14-day one (little used), and once opened (none used).
        expect([color, dark, shade(scale(0.333, 2)), shade(scale(0.857, 2))]).toEqual([color, dark, shade(scale(0, 2)), shade(scale(0, 2))]);
        expect([color, dark, ...[7, 4, 3, 2, 1, 0, -1].map((days) => scale(0.5, days).band)]).toEqual([color, dark, "fresh", "fresh", "near", "near", "soon", "soon", "past"]);
        // The words of 4 days left (fresh) and 2 (near).
        fresh[`${color} ${dark ? "dark" : "light"}`] = [scale(0.5, 4).color, scale(0.5, 2).color];
        expect([color, dark, scale(0.9, 1).color, scale(0.9, 1).ring, scale(1, 0).ring]).toEqual([color, dark, colors.error, colors.error, colors.error]);
      }
    }
    // Material's green (hue 145) and amber (hue 72), harmonized toward each app's colour (none for the grey), at the
    // words' tone: 40 in light, 80 in dark.
    expect(fresh).toEqual({
      "#1C1C1C light": ["#2a6b2a", "#845400"],
      "#1C1C1C dark": ["#91d888", "#ffb95a"],
      "#0B7A5B light": ["#006d3d", "#785a00"],
      "#0B7A5B dark": ["#7cda9c", "#eec055"],
      "#1E86FC light": ["#006d42", "#914c01"],
      "#1E86FC dark": ["#78daa1", "#ffb77e"]
    });
  });

  it("without days left, follow the share used in the same bands", async () => {
    const colors = await schemeOf("#0B7A5B", false);
    const scale = lifeScale(colors, false);
    expect([0, 0.49, 0.5, 0.74, 0.75, 0.99, 1, 1.4].map((used) => scale(used).band)).toEqual(["fresh", "fresh", "near", "near", "soon", "soon", "past", "past"]);
  });

  it("give its last day a short red arc, and keep the full disc and its \"!\" for after its last day ends", async () => {
    const colors = await schemeOf("#0B7A5B", false);
    const scale = lifeScale(colors, false);
    // Its last day: all of its days used, yet not past it.
    expect([scale(1, 0).band, lifeLeft(scale(1, 0))]).toEqual(["soon", 0.1]);
    expect([scale(1, -1).band, lifeLeft(scale(1, -1))]).toEqual(["past", 0]);
    expect(lifeLeft(scale(0.25, 6))).toBe(0.75);
  });

  it("give the past life the most weight: a full error disc, at least 3:1 on every surface, with an on-error mark", async () => {
    for (const color of APP_SWATCHES) {
      for (const dark of [false, true]) {
        const colors = await schemeOf(color, dark);
        const past = lifeScale(colors, dark)(1, -2);
        expect([color, dark, past.ring, past.mark, past.color]).toEqual([color, dark, colors.error, colors["on-error"], colors.error]);
        for (const surface of ["surface", "surface-container-low", "surface-container-high"]) {
          expect([color, dark, surface, contrast(past.ring, colors[surface]) >= 3]).toEqual([color, dark, surface, true]);
        }
        expect([color, dark, contrast(past.mark, past.ring) >= 4.5]).toEqual([color, dark, true]);
      }
    }
  });

  it("keep its words readable (WCAG AA) and its ring visible on the app's surfaces, for every colour an app can pick", async () => {
    for (const color of APP_SWATCHES) {
      for (const dark of [false, true]) {
        const colors = await schemeOf(color, dark);
        const scale = lifeScale(colors, dark);
        for (const days of [9, 3, 2, 1, 0, -1]) {
          const { color: words, ring } = scale(0.5, days);
          for (const surface of ["surface", "surface-container-low", "surface-container-high"]) {
            expect([color, dark, days, surface, contrast(words, colors[surface]) >= 4.5]).toEqual([color, dark, days, surface, true]);
            // A ring is a graphic: WCAG's 3:1 for what it shows.
            expect([color, dark, days, surface, "ring", contrast(ring, colors[surface]) >= 3]).toEqual([color, dark, days, surface, "ring", true]);
          }
        }
      }
    }
  });

  // A track is the ring's quiet rest: in dark it read heavier than in light (1.99:1 against 1.23:1), so it is lower in
  // tone and chroma there, and the two read alike.
  it("draw its track as quietly in dark as in light", async () => {
    for (const color of APP_SWATCHES) {
      const [light, dark] = await Promise.all([schemeOf(color, false), schemeOf(color, true)]);
      const quiet = (colors, isDark) => contrast(lifeScale(colors, isDark)(0.2, 8).track, colors.surface);
      expect([color, Math.abs(quiet(dark, true) - quiet(light, false)) <= 0.15]).toEqual([color, true]);
    }
  });

  it("are none of their own without a clock: an empty used is the scheme's neutral outline", async () => {
    const colors = await schemeOf("#0B7A5B", false);
    expect(lifeScale(colors, false)(null)).toEqual({ color: colors["on-surface-variant"], ring: colors["outline-variant"], track: colors["outline-variant"], mark: null, used: null, band: null });
  });
});

// The item: its ring leads it, its words start its second line in the ring's colour, and its supporting text follows.
describe("a list item's life indicator", () => {
  const ROWS = [
    { id: "1", item: "Milk", used: 0.25, left: 3, life: "3 days left", detail: "Opened yesterday", open: true, state: "Open" },
    { id: "2", item: "Yoghurt", used: 1, left: -4, life: "Past its open life", detail: "Opened 9 days ago", open: true, state: "Open" },
    { id: "3", item: "Long-life milk", used: null, left: null, life: "Keeps unopened", detail: "Bought today", open: false, state: "Unopened" }
  ];
  const runtime = () => reactive({
    data: { things: ROWS },
    loading: new Set(),
    attention: {},
    lists: {},
    dialogs: {},
    state: {},
    screen: { data: { things: { script: "kitchen" } }, content: [] },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    showMore: vi.fn(),
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: null }),
    evaluate: (setting, scope = {}) => {
      if (typeof setting !== "string" || !setting.startsWith("=")) return setting;
      if (setting === "=!row.open") return !scope.values.row.open;
      return scope.values?.row?.[/^=row\.(\w+)$/u.exec(setting)?.[1]];
    }
  });
  const node = {
    type: "list",
    rows: "=data.things",
    title: "=row.item",
    supporting: "=row.detail",
    life: { used: "=row.used", days: "=row.left", label: "=row.life" },
    groupBy: "=row.state",
    trailing: { button: { label: "Opened", icon: "unlock", showIf: "=!row.open", do: [{ notify: "Opened" }], undo: [{ notify: "Not opened" }] } },
    swipe: { label: "Used up", icon: "done", do: [{ notify: "Used up" }], undo: [{ notify: "Back" }] }
  };
  // `after` works the list's own state before it is drawn (a press, as a tap does).
  async function render(dark = false, width = 1400, after = null) {
    const app = createSSRApp({ render: () => h(AppTheme, { theme: { ...DEFAULT_THEME, color: "#0B7A5B" } }, { default: () => h(AppList, { node, path: "content/0" }) }) });
    app.provide(APP_SCREEN_KEY, runtime());
    if (after) {
      app.mixin({
        async serverPrefetch() {
          if (this.$.type === AppList) await after(this.$.setupState);
        }
      });
    }
    const vuetify = vuetifyFor(dark, width);
    app.use(vuetify);
    const html = await renderToString(app);
    return { html, colors: vuetify.theme.themes.value[`app-${dark ? "dark" : "light"}-0b7a5b-soft`].colors };
  }
  const items = (html) => html.split('class="v-list-item ').slice(1);
  /** AppList.vue's own source, for its styles and template, which the client tests don't draw. */
  const listSource = () => readFile(new URL("../../src/components/apps/AppList.vue", import.meta.url), "utf8");
  const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();

  it("leads each item with a ring in its colour, how much of its life is left drawn as its arc", async () => {
    const { html, colors } = await render();
    const scale = lifeScale(colors, false);
    const [milk, yoghurt, longLife] = items(html);
    expect(milk).toMatch(new RegExp(`<div class="app-life[^"]*"[^>]*style="--app-life-color:${scale(0.25, 3).color};--app-life-ring:${scale(0.25, 3).ring};--app-life-track:${scale(0.25, 3).track};"`, "u"));
    expect(/data-left="([^"]*)"/u.exec(milk)?.[1]).toBe("0.75");
    expect(yoghurt).toContain("app-life--past");
    expect(longLife).toContain("app-life--none");
    for (const item of [milk, yoghurt, longLife]) expect(/<svg[^>]*aria-hidden="true"/u.test(item)).toBe(true);
  });

  it("always says its words, in the ring's colour, before its supporting text", async () => {
    const [milk, , longLife] = items((await render()).html);
    expect(text(/<div class="v-list-item-subtitle[^"]*"[^>]*>[\s\S]*?<\/div>/u.exec(milk)?.[0] ?? "")).toBe("3 days left · Opened yesterday");
    expect(milk).toMatch(/<span class="app-life__words"[^>]*>3 days left<\/span>/u);
    expect(text(/<div class="v-list-item-subtitle[^"]*"[^>]*>[\s\S]*?<\/div>/u.exec(longLife)?.[0] ?? "")).toBe("Keeps unopened · Bought today");
  });

  it("is a two-line item even without supporting text", async () => {
    expect(lineCount({ title: "=row.item", life: { used: "=row.used", label: "=row.life" } })).toBe("two");
  });

  it("shows a trailing button only on the rows its showIf keeps", async () => {
    const [milk, , longLife] = items((await render()).html);
    expect(milk).not.toContain('aria-label="Opened: Milk"');
    expect(longLife).toContain('aria-label="Opened: Long-life milk"');
  });

  // Its days pick its colour (D-171 amended): Milk's 3 days left are amber even with only a quarter of its life used.
  it("takes its colour from its days left, beside its share of life used", async () => {
    const { html, colors } = await render();
    const [milk] = items(html);
    expect(/--app-life-color:([^;]*);/u.exec(milk)?.[1]).toBe(lifeScale(colors, false)(0.9, 3).color);
  });

  // Past its life it is the heaviest mark on screen: a full error disc, its "!" on-error.
  it("draws a past life as a full error disc with an on-error mark", async () => {
    const { html, colors } = await render();
    const [, yoghurt] = items(html);
    expect(yoghurt).toMatch(new RegExp(`--app-life-ring:${colors.error};`, "u"));
    expect(yoghurt).toMatch(new RegExp(`--app-life-mark:${colors["on-error"]};`, "u"));
    expect(yoghurt).toMatch(/<circle class="app-life__disc" cx="20" cy="20" r="19"/u);
    expect(yoghurt).not.toContain("app-life__arc");
  });

  // Material 3's list: a 40px leading part, 16px from the item's edge, its words 16px after it, at 72. Vuetify's spacer
  // gives those 16px; a margin of the part's own would add 16 more.
  it("starts the words 16px after its 40px leading part, nothing added", async () => {
    const { html } = await render();
    for (const item of items(html)) expect(/<div class="v-list-item__prepend"[^>]*>([\s\S]*?)<div class="v-list-item__spacer"/u.exec(item)?.[1]).not.toMatch(/\bm[es]-\d/u);
    const source = await listSource();
    const prepend = /<template v-if="node.leading \|\| node.life \|\| keepsSlot" #prepend>([\s\S]*?)<\/template>\n\s*<div v-if="node.overline/u.exec(source)?.[1] ?? "";
    expect(prepend).toContain("<AppLife");
    expect(prepend).not.toMatch(/class="me-4"/u);
  });

  it("names each row's button with its item, as its menu is", async () => {
    const [milk, , longLife] = items((await render()).html);
    expect(longLife).toContain('aria-label="Opened: Long-life milk"');
    expect(milk).toContain('aria-label="Used up: Milk"');
    expect(longLife).toContain('aria-label="Used up: Long-life milk"');
  });

  // A trailing action's target is 48px, its button 40, with 8px between buttons, so the targets meet and never overlap.
  it("gives each trailing button a 48px target, 8px apart", async () => {
    const { html } = await render();
    expect(html).toMatch(/<span class="app-list__actions d-flex align-center ga-2"/u);
    const source = await listSource();
    expect(/\.app-list__action::after \{([^}]*)\}/u.exec(source)?.[1].replace(/\s+/gu, " ").trim()).toBe('content: ""; position: absolute; inset: -4px;');
    // Material 3's icon button: a 24px icon in its 40px button (Vuetify's small button drew 18px).
    expect(/\.app-list__action :deep\(\.v-icon\) \{([^}]*)\}/u.exec(source)?.[1].replace(/\s+/gu, " ").trim()).toBe("font-size: 24px;");
  });

  // On a compact window, where no pointer hovers to show a tooltip, a trailing button says its name: a tonal button.
  it("shows a trailing button's label as a tonal button on a compact window, and its icon wider", async () => {
    const [, , compact] = items((await render(false, 390)).html);
    expect(compact).toMatch(/<button[^>]*class="v-btn[^"]*v-btn--variant-tonal[^"]*app-list__action--labelled[^"]*"[^>]*aria-label="Opened: Long-life milk"[\s\S]*?<span class="v-btn__content"[^>]*>(?:<!--[^>]*-->)*Opened(?:<!--[^>]*-->)*<\/span>/u);
    const [, , wide] = items((await render(false, 1400)).html);
    expect(wide).toMatch(/<button[^>]*class="v-btn v-btn--icon[^"]*"[^>]*aria-label="Opened: Long-life milk"/u);
  });

  // The life words lead the second line and always show; the rest of it wraps with them rather than ending in an
  // ellipsis (D-279, amending D-171's one-line second line: tests/client/appChoicesWrap.vitest.js).
  it("starts its second line with its life words, with no clamp of its own", async () => {
    const source = await listSource();
    expect(source).not.toContain(".app-list__supporting--life {");
    const [milk] = items((await render()).html);
    expect(milk).toMatch(/class="v-list-item-subtitle app-list__supporting app-list__supporting--life"/u);
  });

  // A row that changes group moves there (Vue's FLIP): its headings and rows are one keyed run, so a row keeps its
  // place (and its ring, whose arc then runs) as it moves from Unopened to Open.
  it("keeps its headings and rows in one keyed run, so a row moves between groups", async () => {
    const before = listEntries([{ heading: "Open", rows: [ROWS[0]] }, { heading: "Unopened", rows: [ROWS[2]] }]);
    const after = listEntries([{ heading: "Open", rows: [ROWS[0], ROWS[2]] }]);
    expect(before.map((entry) => entry.key)).toEqual(["heading:Open", "row:1", "heading:Unopened", "row:3"]);
    expect(after.map((entry) => entry.key)).toEqual(["heading:Open", "row:1", "row:3"]);
    const { html } = await render();
    const list = /<div class="v-list[^"]*"[^>]*>([\s\S]*)<\/div>/u.exec(html)?.[1] ?? "";
    // Subheaders and rows are siblings, none wrapped per group.
    expect([...list.matchAll(/class="(v-list-subheader|app-swipe-row)\b/gu)].map((match) => match[1])).toEqual(["v-list-subheader", "app-swipe-row", "app-swipe-row", "v-list-subheader", "app-swipe-row"]);
  });

  // A row's move is the list's own FLIP: its place before the screen's data changed (read before anything renders), and
  // after, each row that moved sliding from where it was. Vue's TransitionGroup measured after a second render in the
  // same flush, so a row opened in the Kitchen jumped; it keeps only the fades of rows coming and going.
  it("slides each row that moved from where it was, and leaves the rest", async () => {
    const before = new Map([["heading:Open", 0], ["row:1", 56], ["heading:Unopened", 128], ["row:3", 184]]);
    const after = new Map([["heading:Open", 0], ["row:1", 56], ["row:3", 128], ["heading:Unopened", 200]]);
    expect(rowMoves(before, after)).toEqual([["row:3", 56], ["heading:Unopened", -72]]);
    // A row that came or went has nowhere to slide from.
    expect(rowMoves(new Map([["row:9", 10]]), new Map([["row:8", 10]]))).toEqual([]);
  });

  // The list mounted as a page mounts it, with no DOM (the client tests draw on the server): its list element a stand-in
  // whose rows sit on a page 56px apart, drawn in the screen's order before its data changes, and in the new order once
  // the list has read where they were (the patch between the list's two reads). Each row's animation is noted. The window
  // says whether motion is reduced.
  async function moved(reduced) {
    vi.stubGlobal("window", { matchMedia: (query) => ({ matches: reduced && query === "(prefers-reduced-motion: reduce)" }) });
    vi.stubGlobal("CSS", { escape: (text) => text });
    const shop = reactive({ data: { things: [{ id: "1", item: "Milk", state: "Open" }, { id: "2", item: "Cream", state: "Open" }, { id: "3", item: "Jam", state: "Unopened" }] } });
    const screen = Object.assign(runtime(), { data: shop.data });
    const grouped = { type: "list", rows: "=data.things", title: "=row.item", groupBy: "=row.state" };
    const page = { drawn: [], next: null, slid: [] };
    const rowOf = (key) => {
      const top = page.drawn.indexOf(key) * 56;
      return { dataset: { rowKey: key }, getBoundingClientRect: () => ({ top }), animate: (frames, options) => page.slid.push([key, frames, options]) };
    };
    const root = {
      querySelectorAll: () => {
        const rows = page.drawn.map(rowOf);
        if (page.next) [page.drawn, page.next] = [page.next, null];
        return rows;
      },
      querySelector: (selector) => rowOf(/data-row-key="([^"]+)"/u.exec(selector)[1])
    };
    const list = bareMountChild(AppList, () => ({ node: grouped, path: "content/0" }), { [APP_SCREEN_KEY]: screen }, [vuetifyFor(false, 1400)]);
    list.state().items = { $el: root };
    page.drawn = ["heading:Open", "row:1", "row:2", "heading:Unopened", "row:3"];
    page.next = ["heading:Open", "row:1", "heading:Unopened", "row:2", "row:3"];
    // Cream is used up and put away: it moves from Open to Unopened.
    shop.data.things[1].state = "Unopened";
    await nextTick();
    list.unmount();
    return page.slid;
  }

  it("slides each row that moved from where it was, 300ms on Material 3's emphasized easing", async () => {
    const easing = { duration: 300, easing: "cubic-bezier(0.2, 0, 0, 1)" };
    expect(await moved(false)).toEqual([
      ["heading:Unopened", [{ transform: "translateY(56px)" }, { transform: "none" }], easing],
      ["row:2", [{ transform: "translateY(-56px)" }, { transform: "none" }], easing]
    ]);
  });

  it("jumps under reduced motion", async () => {
    expect(await moved(true)).toEqual([]);
  });

  it("fades rows coming and going, and not under reduced motion", () => {
    const css = parse(readFileSync(new URL("../../src/components/apps/AppList.vue", import.meta.url), "utf8")).descriptor.styles.map((style) => style.content).join("\n");
    const rule = (selector) => /\{([^}]*)\}/u.exec(css.slice(css.indexOf(`${selector} {`)))?.[1].replace(/\s+/gu, " ").trim();
    expect(rule(".app-list-row-enter-active,\n.app-list-row-leave-active")).toBe("transition: opacity 200ms linear;");
    expect(rule("  .app-list-row-enter-active,\n  .app-list-row-leave-active")).toBe("transition: none;");
    expect(css.indexOf("  .app-list-row-enter-active,\n  .app-list-row-leave-active {")).toBeGreaterThan(css.indexOf("@media (prefers-reduced-motion: reduce) {"));
  });

  // The Undo snackbar says what happened: the step's own notify, else the action and its item.
  it("says what happened in its Undo snackbar: its steps' notify, else the action and its item", async () => {
    expect(undoWords({ effects: [{ notify: "Milk marked used up" }] }, "Used up", "Milk")).toBe("Milk marked used up");
    expect(undoWords({ effects: [] }, "Used up", "Milk")).toBe("Used up: Milk");
    expect(undoWords({ effects: [{ go: { screen: "x" } }] }, "Opened", "")).toBe("Opened");
  });

  it("offers Undo after a trailing button that can be undone", async () => {
    const { html } = await render(false, 1400, (setup) => setup.pressButton(ROWS[2]));
    const snackbar = /<div class="v-snackbar app-snackbar"[^>]*>[\s\S]*$/u.exec(html)?.[0] ?? "";
    expect(text(snackbar)).toBe("Opened: Long-life milk Undo");
  });
});
