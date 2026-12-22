import { readFileSync } from "node:fs";
import { createSSRApp, h, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { parse } from "@vue/compiler-sfc";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions, materialThemes } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SWATCHES } from "../../src/theme/palettes.js";
import { APP_LAYER_KEY, APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import { APP_PANE_KEY, platformEntries } from "../../src/components/apps/appPanes.js";
import { DEFAULT_THEME, __testables } from "../../packages/apps/src/shared/theme/index.js";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import AppList from "../../src/components/apps/AppList.vue";
import AppChips from "../../src/components/apps/AppChips.vue";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppQuickAdd from "../../src/components/apps/AppQuickAdd.vue";
import AppBarHeading from "../../src/components/apps/AppBarHeading.vue";
import AppMoreMenu from "../../src/components/apps/AppMoreMenu.vue";

// An app's parts as Material 3 draws them (D-167): its scheme from its one colour in the person's light or dark, a
// focus ring on every control, list items of Material 3's heights, only the pressed control pending, 48dp targets, the
// bar's title as the page's h1, a menu that says it is one, and an Undo that clears the bottom bar and the FAB.

// On the server Vuetify's overlays render nothing: a menu and a snackbar here render their content in place, as they do
// once open, and say where the snackbar is attached.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VMenu: defineComponent({
      name: "VMenu",
      setup: (_props, { slots }) => () => render("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()])
    })
  };
});
vi.mock("vuetify/components/VSnackbar", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VSnackbar: defineComponent({
      name: "VSnackbar",
      inheritAttrs: false,
      props: { attach: { type: [Object, String, Boolean], default: undefined } },
      setup: (props, { slots, attrs }) => () => render("div", { class: ["v-snackbar", attrs.class], style: attrs.style, "data-attached": props.attach && typeof props.attach === "object" ? props.attach.id : "" }, slots.default?.())
    })
  };
});
// An app's chat as its panel holds it: the shell's chat view a stand-in drawing what the chat puts over its box, and
// the chats' routes stand-ins with nothing in the chat.
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { default: defineComponent({ name: "MercbotChatPanel", setup: (_props, { slots }) => () => render("div", slots.notice?.()) }) };
});
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: async () => {},
  chatsApi: { get: async () => ({ chat: null }), messages: async () => ({ messages: [], more: false }), markRead: async () => {}, reply: async () => ({ messages: [] }) }
}));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

const ROWS = [
  { id: "1", name: "Milk", aisle: "Dairy", qty: "2", done: false },
  { id: "2", name: "Bread", aisle: "Bakery", qty: "1", done: true }
];
function screenRuntime({ rows = ROWS, content = [], busy = false } = {}) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { content, data: { all: { from: "items" } } },
    busy: { value: busy },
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
function vuetifyFor({ dark = false, width = 390 } = {}) {
  const options = createMaterialVuetifyOptions(theme);
  return createVuetify({ ...options, theme: { ...options.theme, defaultTheme: dark ? "dark" : "light" }, ssr: { clientWidth: width, clientHeight: 800 } });
}
async function render(component, props, { runtime = screenRuntime(), vuetify = vuetifyFor(), layer = null, pane = null, slots } = {}) {
  const app = createSSRApp({ render: () => h(component, props, slots) });
  app.provide(APP_SCREEN_KEY, runtime);
  if (layer) app.provide(APP_LAYER_KEY, ref(layer));
  if (pane) app.provide(APP_PANE_KEY, pane);
  app.use(vuetify);
  return renderToString(app);
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
// A component's CSS, every <style> block of it.
const styleOf = (file) => parse(readFileSync(new URL(`../../src/components/apps/${file}`, import.meta.url), "utf8")).descriptor.styles.map((style) => style.content).join("\n");
// The declarations of the rule whose selector list is exactly `selector`, whitespace aside.
function rule(css, selector) {
  const wanted = selector.replace(/\s+/gu, " ").trim();
  for (const [, selectors, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
    if (selectors.replace(/\/\*[\s\S]*?\*\//gu, "").replace(/\s+/gu, " ").trim() === wanted) {
      return Object.fromEntries(body.split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name, value]) => name && value).map(([name, ...value]) => [name, value.join(":")]));
    }
  }
  return null;
}
const { contrast } = __testables;
const checklist = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }], undo: [{ notify: "Not got" }] } } };

describe("an app's light or dark", () => {
  const themeClass = (html) => /v-theme--(app-[a-z0-9-]+)/u.exec(html)?.[1];

  it("follows the person's own choice by default: dark when the page is dark, light when it is light", async () => {
    expect(DEFAULT_THEME.mode).toBe("system");
    expect(themeClass(await render(AppTheme, { theme: DEFAULT_THEME }, { vuetify: vuetifyFor({ dark: true }) }))).toBe("app-dark-1c1c1c-soft");
    expect(themeClass(await render(AppTheme, { theme: DEFAULT_THEME }, { vuetify: vuetifyFor({ dark: false }) }))).toBe("app-light-1c1c1c-soft");
  });

  it("keeps the light or dark a home's look fixes, whatever the page is", async () => {
    expect(themeClass(await render(AppTheme, { theme: { ...DEFAULT_THEME, mode: "light" } }, { vuetify: vuetifyFor({ dark: true }) }))).toBe("app-light-1c1c1c-soft");
    expect(themeClass(await render(AppTheme, { theme: { ...DEFAULT_THEME, mode: "dark", corners: "round" } }))).toBe("app-dark-1c1c1c-round");
  });
});

describe("an app's colours", () => {
  async function schemeOf(color, dark) {
    const vuetify = vuetifyFor({ dark });
    await render(AppTheme, { theme: { ...DEFAULT_THEME, color } }, { vuetify });
    return vuetify.theme.themes.value[`app-${dark ? "dark" : "light"}-${color.slice(1).toLowerCase()}-soft`];
  }

  it("are Material 3's whole scheme from the app's one colour, in light and dark, the way the main theme's are", async () => {
    const generated = materialThemes("#0B7A5B");
    for (const dark of [false, true]) {
      const { colors } = await schemeOf("#0B7A5B", dark);
      const expected = generated[dark ? "dark" : "light"].colors;
      for (const role of ["primary", "on-primary", "primary-container", "on-primary-container", "secondary", "secondary-container", "on-secondary-container", "tertiary-container", "surface", "surface-container-high", "on-surface-variant", "outline-variant", "inverse-surface"]) {
        expect([role, colors[role]]).toEqual([role, expected[role]]);
      }
    }
  });

  it("draw a colour with no hue, such as black, in greys: no role takes Mercbot's blue or a hue of its own", async () => {
    const light = (await schemeOf("#1C1C1C", false)).colors;
    const dark = (await schemeOf("#1C1C1C", true)).colors;
    expect([light.primary, light["primary-container"], light["secondary-container"], light.surface]).toEqual(["#000000", "#3b3b3b", "#d4d4d4", "#f9f9f9"]);
    expect([dark.primary, dark["primary-container"], dark["secondary-container"], dark.surface]).toEqual(["#ffffff", "#d4d4d4", "#474747", "#131313"]);
    const grey = (hex) => hex.slice(1, 3) === hex.slice(3, 5) && hex.slice(3, 5) === hex.slice(5, 7);
    for (const colors of [light, dark]) {
      const tinted = Object.entries(colors).filter(([role, hex]) => /^(on-)?(primary|secondary|tertiary|surface|background|outline|inverse)/u.test(role) && !grey(hex));
      expect(tinted).toEqual([]);
    }
  });

  it("keep text and controls readable (WCAG AA) for every colour an app can pick, in light and dark", async () => {
    const pairs = [["on-primary", "primary"], ["on-primary-container", "primary-container"], ["on-secondary-container", "secondary-container"], ["on-surface", "surface"], ["on-surface-variant", "surface-container-high"], ["inverse-on-surface", "inverse-surface"]];
    for (const color of APP_SWATCHES) {
      for (const dark of [false, true]) {
        const { colors } = await schemeOf(color, dark);
        for (const [text, on] of pairs) expect([color, dark, text, contrast(colors[text], colors[on]) >= 4.5]).toEqual([color, dark, text, true]);
        expect([color, dark, "primary on surface", contrast(colors.primary, colors.surface) >= 3]).toEqual([color, dark, "primary on surface", true]);
      }
    }
  });

  it("give dialogs, which open outside the app, the look's corners through the app's theme", async () => {
    expect((await schemeOf("#0B7A5B", false)).variables["app-corner"]).toBe("8px");
    const css = styleOf("AppTheme.vue");
    expect(rule(css, '.v-overlay[class*="v-theme--app-"] .v-field')).toEqual({ "border-radius": "var(--v-app-corner)" });
    expect(rule(css, '.v-overlay[class*="v-theme--app-"] .v-btn:not(.v-btn--icon)')).toEqual({ "border-radius": "var(--v-app-corner)" });
    expect(rule(css, ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-btn--icon')).toEqual({ "border-radius": "50%" });
  });
});

describe("an app's controls on keyboard focus", () => {
  it("show the secondary focus ring, 2px and set 2px off, on buttons, chips, checkboxes and links; list rows inside", () => {
    const css = styleOf("AppTheme.vue");
    const ring = { outline: "2px solid rgb(var(--v-theme-secondary))", "outline-offset": "2px" };
    expect(rule(css, ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) :is(.v-btn, .v-chip, a, button):focus-visible')).toEqual(ring);
    expect(rule(css, ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-selection-control--focus-visible .v-selection-control__input')).toEqual(ring);
    expect(rule(css, ':is(.app-theme, .v-overlay[class*="v-theme--app-"]) .v-list-item:focus-visible')).toEqual({ ...ring, "outline-offset": "-2px" });
  });
});

describe("a list's items", () => {
  // Taller as long words wrap, never cut (D-279: tests/client/appChoicesWrap.vitest.js).
  it("are 56, 72 and 88 high with one, two and three lines", () => {
    const css = styleOf("AppList.vue");
    expect(rule(css, ".app-list__item.v-list-item--one-line")).toEqual({ "min-height": "56px", "padding-block": "8px" });
    expect(rule(css, ".app-list__item.v-list-item--two-line")).toEqual({ "min-height": "72px", "padding-block": "12px" });
    expect(rule(css, ".app-list__item.v-list-item--three-line")).toEqual({ "min-height": "88px", "padding-block": "12px" });
    expect(rule(css, ".app-list__supporting")).toEqual({ "font-size": "14px", "line-height": "20px" });
  });

  it("keep their words on the screen's keyline: a list without a leading control keeps its slot when another list on the screen has one", async () => {
    const plain = { type: "list", rows: "=data.all", title: "=row.name" };
    const alone = await render(AppList, { node: plain, path: "content/1" }, { runtime: screenRuntime({ content: [plain] }) });
    expect(alone).not.toContain("app-list__slot");
    const beside = await render(AppList, { node: plain, path: "content/1" }, { runtime: screenRuntime({ content: [checklist, plain] }) });
    expect(beside.match(/class="app-list__slot"/gu)).toHaveLength(2);
    // A screen's own list reaches into the screen's margin, so its words start where the headings, chips and fields do.
    expect(alone).toContain("app-list--bleed");
    expect(await render(AppList, { node: plain, path: "content/3/content/0" })).not.toContain("app-list--bleed");
    expect(rule(styleOf("AppList.vue"), ".app-list--bleed")).toEqual({ "margin-inline": "-16px" });
  });

  // The slot lines a list's words up with another list's beside it in the same pane; a supporting pane is a pane of its
  // own, so its lists line up among themselves, never with the main list's checkboxes (Shopping's Running low sat 56px in).
  it("keep the leading slot within one pane only: a supporting pane's lists line up among themselves", async () => {
    const plain = { type: "list", rows: "=data.all", title: "=row.name" };
    const supporting = { type: "supporting", label: "Also", content: [{ type: "text", value: "Running low" }, plain] };
    const content = [checklist, supporting];
    const inPane = await render(AppList, { node: plain, path: "content/1/content/1" }, { runtime: screenRuntime({ content }) });
    expect(inPane).not.toContain("app-list__slot");
    // Its words start on the pane's keyline, where its title's do: it reaches into the pane's margin as a screen's does.
    expect(inPane).toContain("app-list--bleed");
    // Beside a list in its own pane with a leading icon, it keeps the slot.
    const iconList = { ...plain, leading: { icon: "box" } };
    const paired = [checklist, { ...supporting, content: [iconList, plain] }];
    const beside = await render(AppList, { node: plain, path: "content/1/content/1" }, { runtime: screenRuntime({ content: paired }) });
    expect(beside.match(/class="app-list__slot"/gu)).toHaveLength(2);
    // And the main pane's list never takes it from the supporting pane's.
    const main = await render(AppList, { node: plain, path: "content/0" }, { runtime: screenRuntime({ content: [plain, { ...supporting, content: [checklist] }] }) });
    expect(main).not.toContain("app-list__slot");
    // A section title starts a section of its own: Running low's words start on the keyline under its title, whatever
    // Got today's checklist under the next title does (Shopping's pane).
    const title = (value) => ({ type: "text", value, size: "title" });
    // A title in a row (beside its section's button, as Running low's Add them all) starts a section as well.
    const titleRow = (value) => ({ type: "row", content: [title(value), { type: "button", label: "Add them all", do: [{ notify: "Added" }] }] });
    const sections = [{ type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: checklist.leading.checkbox } }, { ...supporting, content: [titleRow("Running low"), plain, title("Got today"), checklist] }];
    const running = await render(AppList, { node: plain, path: "content/1/content/1" }, { runtime: screenRuntime({ content: sections }) });
    expect(running).not.toContain("app-list__slot");
    const after = [{ ...supporting, content: [title("Got today"), checklist, titleRow("Running low"), plain] }];
    expect(await render(AppList, { node: plain, path: "content/0/content/3" }, { runtime: screenRuntime({ content: after }) })).not.toContain("app-list__slot");
  });

  it("have one subheader style, Material 3's title-small, beside title-medium section titles", async () => {
    expect(rule(styleOf("AppList.vue"), ".app-list__heading")).toEqual({ "font-size": "14px", "line-height": "20px", "font-weight": "600", color: "rgb(var(--v-theme-on-surface-variant))" });
    const css = styleOf("AppNode.vue");
    expect(rule(css, ".app-subheader")).toEqual({ "font-size": "14px", "line-height": "20px", "font-weight": "600", color: "rgb(var(--v-theme-on-surface-variant))" });
    expect(rule(css, ".app-text--title")).toEqual({ "font-size": "16px", "line-height": "24px", "font-weight": "600", margin: "0" });
    expect(await render(AppNode, { node: { type: "text", value: "Running low", size: "title" }, path: "content/0" })).toContain('class="app-text--title"');
  });
});

// While a press's steps run, the pressed control alone is pending (v-pending, set as it mounts in a browser); nothing is
// disabled, so nothing fades to 38% for the moment the steps take, and every other control stays usable.
describe("controls while some steps run", () => {
  const disabledOf = (html) => html.match(/<(input|button)\b[^>]*\sdisabled(=""|(?=[\s/>]))[^>]*>|v-btn--disabled|v-input--disabled/gu) || [];

  it("leave a button and a quick-add box as they were", async () => {
    const busy = screenRuntime({ busy: true });
    expect(disabledOf(await render(AppNode, { node: { type: "button", label: "Add them all", icon: "add", do: [{ notify: "Added" }] }, path: "content/2" }, { runtime: busy }))).toEqual([]);
    expect(disabledOf(await render(AppQuickAdd, { node: { type: "input", label: "Add", onEnter: [{ notify: "Added" }] }, path: "content/0" }, { runtime: busy }))).toEqual([]);
  });

  it("still disable a button whose own rule says it can't run", async () => {
    expect(disabledOf(await render(AppNode, { node: { type: "button", label: "Save", disabled: true, do: [{ notify: "Saved" }] }, path: "content/2" }))).toHaveLength(1);
  });
});

describe("an app's touch targets", () => {
  it("make a row's text button a 40dp button (Material 3's 48dp target), never a small 28dp one", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.name", trailing: { button: { label: "Add", do: [{ notify: "Added" }] } } };
    const buttons = (await render(AppList, { node, path: "content/0" })).match(/<button\b[^>]*class="[^"]*v-btn[^"]*"/gu);
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toContain("v-btn--size-default");
      expect(button).not.toContain("v-btn--size-small");
    }
  });

  it("give menu items 48dp rows: no compact menu list", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.name", trailing: { menu: [{ label: "Remove", icon: "close", do: [{ notify: "Gone" }] }] } };
    const html = await render(AppList, { node, path: "content/0" });
    expect(html).toContain('role="menu"');
    expect(html).not.toContain("v-list--density-compact");
    const more = await render(AppMoreMenu, { groups: platformEntries({ settings: null }) });
    expect(more).not.toContain("v-list--density-compact");
    expect(more).not.toContain("v-list--nav");
  });

  it("set stacked filter chips 16px apart, so their 48dp targets meet and never overlap", async () => {
    const chips = { type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.done", do: [{ notify: "Picked" }] };
    const html = await render(AppChips, { node: chips, path: "content/0" });
    expect(html).toContain("app-chips__row");
    expect(html).not.toContain("ga-2");
    expect(rule(styleOf("AppChips.vue"), ".app-chips__row")).toEqual({ display: "flex", "flex-wrap": "wrap", "column-gap": "8px", "row-gap": "16px" });
  });

  it("make the chat's suggested questions 32dp chips (48dp targets) in one row that slides sideways (D-204)", async () => {
    // The chat open, before the person has written.
    const app = createSSRApp({ render: () => h(AppBotChat, { slug: "desk", bot: { name: "Chorus" }, suggestions: ["What goes out today?", "Who's in?"], snapshot: () => ({}) }) });
    app.use(vuetifyFor());
    app.mixin({ serverPrefetch() { if (this.$.type === AppBotChat) this.$.setupState.chat = { id: "36" }; } });
    const html = await renderToString(app);
    const chips = html.match(/<[a-z]+\b[^>]*class="[^"]*\bapp-bot-chat__chip\b[^"]*"[^>]*>/gu) || [];
    expect(chips.map((chip) => /\bv-chip--size-([a-z-]+)/u.exec(chip)?.[1])).toEqual(["default", "default"]);
    expect(rule(styleOf("AppBotChat.vue"), ".app-bot-chat__chips")).toMatchObject({ "column-gap": "8px", "flex-wrap": "nowrap", "overflow-x": "auto" });
  });
});

describe("an app's bar title", () => {
  it("is the page's one h1, on the app's main screens and below them", async () => {
    const app = { name: "Shopping list", icon: "cart", color: "#1E86FC" };
    const below = await render(AppBarHeading, { app, title: "Apples" });
    expect(below.match(/<h1\b/gu)).toHaveLength(1);
    expect(text(below.slice(below.indexOf("<h1")))).toBe("Apples");
    // The screen's title is the one the browser tests find; the app's name is not.
    expect(below).toContain('data-testid="app-screen-title"');
    const top = await render(AppBarHeading, { app, title: "" });
    expect(top.match(/<h1\b/gu)).toHaveLength(1);
    expect(text(top.slice(top.indexOf("<h1")))).toBe("Shopping list");
    expect(top).not.toContain("app-screen-title");
  });
});

describe("the bar's More menu", () => {
  it("is a menu of menu items", async () => {
    const html = await render(AppMoreMenu, { groups: platformEntries({ settings: { path: "/w/home/apps/shopping/settings" } }) });
    expect(html).toMatch(/<div[^>]*class="v-list[^"]*"[^>]*role="menu"|<div[^>]*role="menu"[^>]*class="v-list/u);
    const items = html.match(/<(a|div)\b[^>]*class="v-list-item(?: [^"]*)?"[^>]*>/gu);
    expect(items).toHaveLength(4);
    for (const item of items) expect(item).toContain('role="menuitem"');
  });
});

describe("a swipe's Undo", () => {
  // It opens over the page, as every app snackbar does, as high as the frame says (--app-snackbar-bottom on the page's
  // root: a phone's navigation bar and a FAB), 8px clear; Vuetify keeps it clear of the home bar itself.
  it("sits above the phone's navigation bar and the FAB, by the frame's own variable", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.name", swipe: { label: "Removed", icon: "close", do: [{ notify: "Gone" }], undo: [{ notify: "Back" }] } };
    const list = await render(AppList, { node, path: "content/0" }, { layer: { id: "layer" } });
    const table = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }], swipe: node.swipe }, path: "content/0" }, { layer: { id: "layer" } });
    for (const html of [list, table]) {
      const snackbar = /<div class="v-snackbar app-snackbar"[^>]*>/u.exec(html)?.[0];
      expect(snackbar).toContain('style="margin-bottom:calc(8px + var(--app-snackbar-bottom, 0px));"');
      // Not held in the frame's layer: it opens over the page, where the variable is (the page's root).
      expect(snackbar).not.toMatch(/data-attached="\w/u);
    }
  });
});

describe("a list beside the item it opens (list-detail)", () => {
  it("marks the item shown in the pane beside it as selected, and no other", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    const pane = { selected: (part, record) => part === node && record.id === "2" };
    const items = (await render(AppList, { node, path: "content/0" }, { pane })).match(/<[a-z]+\b[^>]*class="v-list-item(?: [^"]*)?"[^>]*>/gu);
    expect(items.map((item) => item.includes("v-list-item--active"))).toEqual([false, true]);
    const alone = (await render(AppList, { node, path: "content/0" })).match(/<[a-z]+\b[^>]*class="v-list-item(?: [^"]*)?"[^>]*>/gu);
    expect(alone.map((item) => item.includes("v-list-item--active"))).toEqual([false, false]);
  });
});

describe("a field part", () => {
  it("is Material 3's value-first read view (AppField): the value as the headline, its label under it", async () => {
    const html = await render(AppNode, { node: { type: "field", label: "Unit", value: "2 bags" }, path: "content/0" });
    const field = /<dl class="app-field"[\s\S]*?<\/dl>/u.exec(html)?.[0] ?? "";
    expect(field).toMatch(/<dt class="app-field__label"[^>]*>Unit<\/dt><dd class="app-field__value"[^>]*>(<!--\[-->)?2 bags(<!--\]-->)?<\/dd>/u);
    // The label comes first in the page, so it is read as "Unit, 2 bags"; the value shows above it.
    expect(rule(styleOf("AppField.vue"), ".app-field")).toMatchObject({ "flex-direction": "column-reverse" });
  });
});

// A record's page (a cheap model's Plant Care, 30 Nov): its dates read as the person's own locale writes them, in a
// field and in a list alike, and a field with nothing in it says "Not set" quietly instead of a dash.
describe("a record page's field values", () => {
  const FIELDS = [
    { key: "last", label: "Last watered", type: "date" },
    { key: "notes", label: "Notes", type: "longtext" },
    { key: "photo", label: "Photo", type: "image" },
    { key: "done", label: "Done", type: "yesno" }
  ];
  const one = { last: "2026-11-30", notes: null, photo: null, done: false, text: "2026-12-03", mixed: "next on 2026-12-03", blank: "" };
  const written = { ...one, notes: "Hello!\n\nHere's what we shared this week." };
  /** A screen runtime holding one record under `data.one`, whose table has FIELDS, and formulas reading `=data.one.<name>`. */
  const recordRuntime = () => ({
    ...screenRuntime(),
    data: { one, all: [one] },
    lists: { all: { page: 1, sort: "", search: "", total: 1, capped: false } },
    queryTable: (name) => (name === "one" ? { fields: FIELDS } : null),
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: FIELDS } }),
    evaluate: (setting, scope = {}) => {
      const read = /^=data\.one\.(\w+)$/u.exec(String(setting))?.[1];
      if (read) return one[read];
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  const fieldHtml = async (setting) => {
    const html = await render(AppNode, { node: { type: "field", label: "Shown", value: setting }, path: "content/0" }, { runtime: recordRuntime() });
    return /<dl class="app-field"[\s\S]*?<\/dl>/u.exec(html)?.[0] ?? "";
  };
  const valueOf = (field) => text(/<dd class="app-field__value[^"]*"[\s\S]*?<\/dd>/u.exec(field)?.[0] ?? "");
  /** The browser's locale for a moment: dates are written with whatever `toLocaleDateString(undefined, ...)` gives. */
  async function inLocale(locale, work) {
    const original = Date.prototype.toLocaleDateString;
    const spy = vi.spyOn(Date.prototype, "toLocaleDateString").mockImplementation(function (_default, options) {
      return original.call(this, locale, options);
    });
    try {
      return await work();
    } finally {
      spy.mockRestore();
    }
  }

  it("shows a date field in the person's locale, not as the stored 2026-11-30", async () => {
    expect(await inLocale("en-GB", async () => valueOf(await fieldHtml("=data.one.last")))).toBe("30 Nov 2026");
    expect(await inLocale("de-DE", async () => valueOf(await fieldHtml("=data.one.last")))).toBe("30.11.2026");
  });

  it("shows a script's whole-value day (2026-12-03) the same way, and leaves any other text as it is", async () => {
    expect(await inLocale("en-GB", async () => valueOf(await fieldHtml("=data.one.text")))).toBe("3 Dec 2026");
    expect(valueOf(await fieldHtml("=data.one.mixed"))).toBe("next on 2026-12-03");
  });

  it("shows a date in a list's items the way a field shows it", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.last" };
    const html = await inLocale("en-GB", () => render(AppList, { node, path: "content/0" }, { runtime: recordRuntime() }));
    expect(text(html)).toBe("30 Nov 2026");
  });

  it("shows a script's whole-value day in a list's items too, a title and supporting text alike, and other text as it is", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.text", supporting: "=row.mixed" };
    const html = await inLocale("en-GB", () => render(AppList, { node, path: "content/0" }, { runtime: recordRuntime() }));
    expect(text(html)).toBe("3 Dec 2026 next on 2026-12-03");
  });

  it("says Not set, quietly, for a field with nothing in it: text, a picture, or a formula with no value", async () => {
    for (const setting of ["=data.one.notes", "=data.one.photo", "=data.one.blank", "=data.one.missing"]) {
      const field = await fieldHtml(setting);
      expect(valueOf(field)).toBe("Not set");
      expect(field).toContain("app-field__value--empty");
    }
  });

  it("keeps a value that is set at full strength, a yes/no that is off included", async () => {
    for (const setting of ["=data.one.done", "=data.one.last"]) expect(await fieldHtml(setting)).not.toContain("app-field__value--empty");
    expect(valueOf(await fieldHtml("=data.one.done"))).toBe("No");
  });

  it("keeps a long text's line breaks, a newsletter's paragraphs, and no other value's (D-200)", async () => {
    const runtime = { ...recordRuntime(), data: { one: written, all: [written] }, evaluate: (setting) => written[/^=data\.one\.(\w+)$/u.exec(String(setting))?.[1]] };
    const long = /<dl class="app-field"[\s\S]*?<\/dl>/u.exec(await render(AppNode, { node: { type: "field", label: "Words", value: "=data.one.notes" }, path: "content/0" }, { runtime }))?.[0] ?? "";
    expect(long).toContain("app-field__value--long");
    expect(long).toContain("Hello!\n\nHere&#39;s what we shared this week.");
    expect(await fieldHtml("=data.one.mixed")).not.toContain("app-field__value--long");
    expect(await fieldHtml("=data.one.notes")).not.toContain("app-field__value--long");
    expect(rule(styleOf("AppField.vue"), ".app-field__value--long")).toEqual({ "white-space": "pre-line" });
  });

  it("draws the Not set words in on-surface-variant, the label's colour", () => {
    expect(rule(styleOf("AppField.vue"), ".app-field__value--empty")).toEqual({ color: "rgb(var(--v-theme-on-surface-variant))" });
  });
});

// A list stops at its query's page; read as if it were whole, the rest went missing silently. At its end it says how
// many of how many it shows and has Show more, which reads the next page into the list (the runtime's showMore); a
// grouped list keeps one heading a group however many pages it spans.
describe("a long list", () => {
  const MANY = Array.from({ length: 200 }, (_, index) => ({ id: String(index + 1), name: `Thing ${index + 1}`, aisle: index < 120 ? "Dairy" : "Bakery" }));
  const long = (shown, total) => Object.assign(screenRuntime({ rows: MANY.slice(0, shown) }), { lists: { all: { page: 1, more: 0, extending: false, sort: "", search: "", total, capped: false } }, showMore: vi.fn() });
  const node = { type: "list", rows: "=data.all", title: "=row.name" };
  const moreButton = (html) => /<button\b[^>]*app-list__more[^>]*>[\s\S]*?<\/button>/u.exec(html)?.[0] ?? null;

  it("ends with how many it shows of how many, and Show more", async () => {
    const html = await render(AppList, { node, path: "content/0" }, { runtime: long(100, 250) });
    expect(text(moreButton(html) ?? "")).toBe("Show more");
    expect(text(/<p\b[^>]*role="status"[^>]*>[\s\S]*?<\/p>/u.exec(html)?.[0] ?? "")).toBe("100 of 250");
  });

  it("has no Show more once all of it is shown", async () => {
    const html = await render(AppList, { node, path: "content/0" }, { runtime: long(200, 200) });
    expect(moreButton(html)).toBeNull();
    expect(html).not.toContain('role="status"');
  });

  it("keeps one heading a group across its pages", async () => {
    const html = await render(AppList, { node: { ...node, groupBy: "=row.aisle" }, path: "content/0" }, { runtime: long(200, 250) });
    expect([...html.matchAll(/<div class="v-list-subheader[^"]*app-list__heading[^"]*"[^>]*>([\s\S]*?)<\/div><\/div>/gu)].map(([, inside]) => text(inside))).toEqual(["Dairy", "Bakery"]);
  });
});

// An input's helper text and suffix (D-170 amended): a quick add's example under it, and a box's unit after it.
describe("an input with a hint and a suffix", () => {
  it("shows a quick add's hint under it, and a box's suffix after what's typed", async () => {
    const quick = await render(AppQuickAdd, { node: { type: "input", label: "Add to the list", icon: "add", hint: 'Like "2 milk"', onEnter: [{ notify: "Added" }] }, path: "content/0" });
    expect(/<div class="v-messages__message"[^>]*>([^<]*)</u.exec(quick)?.[1]).toBe("Like &quot;2 milk&quot;");
    expect(await render(AppQuickAdd, { node: { type: "input", label: "Add to the list", icon: "add", onEnter: [{ notify: "Added" }] }, path: "content/0" })).not.toContain("v-messages__message");
    const box = await render(AppNode, { node: { type: "input", bind: "state.days", label: "Keeps for", inputType: "number", suffix: "days" }, path: "content/0" });
    expect(/<span class="v-text-field__suffix__text"[^>]*>([^<]*)</u.exec(box)?.[1]).toBe("days");
  });

  // A hint wraps and is never cut off: Material 3's body-small 12/16 lines in a box that grows with them.
  it("wraps a long hint whole, in a quick add and in a box alike", () => {
    for (const [file, base] of [["AppQuickAdd.vue", ".app-quick-add"], ["AppNode.vue", ".app-input"]]) {
      const css = styleOf(file);
      expect(rule(css, `${base} :deep(.v-messages__message)`)).toEqual({ "line-height": "16px" });
      expect(rule(css, `${base} :deep(.v-input__details)`)).toEqual({ overflow: "visible" });
    }
  });
});

// A picture in an app's screen that couldn't load (its file gone, or the network down) says so in its place, at its
// size, never an empty box (the person's standing rule, 3 Dec): a table's thumbnail and a field's picture show the
// picture icon (a field's with words too), named for a screen reader; a list's avatar shows its item's letter, as one
// without a picture does; an app's tile shows its set picture, and the bar's logo gives way to the app's tile.
describe("a picture that couldn't load", () => {
  const FIELDS = [{ key: "name", label: "Name", type: "text" }, { key: "photo", label: "Photo", type: "image" }];
  const FERN = { id: "1", name: "Fern", photo: { path: "/files/db/items/1/fern.jpg", name: "fern.jpg" } };
  const BASIL = { id: "2", name: "Basil", photo: { path: "/files/db/items/2/basil.jpg", name: "basil.jpg" } };
  const pictureRuntime = () => ({
    ...screenRuntime({ rows: [FERN, BASIL] }),
    data: { all: [FERN, BASIL], one: FERN },
    queryTable: (name) => (name === "one" ? { fields: FIELDS } : null),
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: FIELDS } }),
    evaluate: (setting, scope = {}) => {
      const read = /^=data\.one\.(\w+)$/u.exec(String(setting))?.[1];
      if (read) return FERN[read];
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  /** The part's HTML after the browser's error event for each of `failed` in `component`, as its picture would send it. */
  async function failing(component, props, failed, { inside = component, call = "pictureFailed", runtime = pictureRuntime() } = {}) {
    const app = createSSRApp({ render: () => h(component, props) });
    app.provide(APP_SCREEN_KEY, runtime);
    app.use(vuetifyFor());
    app.mixin({ serverPrefetch() { if (this.$.type === inside) for (const path of failed) this.$.setupState[call](path); } });
    return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
  }
  const tile = (size) => new RegExp(`<div class="app-picture-failed bg-surface-container-low rounded-(?:sm|lg)" role="img" aria-label="Picture that couldn't load: fern\\.jpg" style="width:${size}px;height:${size}px;"><i[^>]*aria-hidden="true"[^>]*>`, "u");

  it("is a table's thumbnail: the picture icon in its 40px box, named for the picture; the other row's stays", async () => {
    const node = { type: "table", rows: "=data.all", columns: [{ label: "Photo", value: "=row.photo" }, { label: "Name", value: "=row.name" }] };
    const html = await failing(AppNode, { node, path: "content/0" }, [FERN.photo.path]);
    expect(html).toMatch(tile(40));
    expect(html).not.toContain('aria-label="fern.jpg"');
    expect(html.match(/role="img" aria-label="Picture that couldn't load/gu)).toHaveLength(1);
    expect(html).toMatch(/<div class="v-responsive v-img[^"]*" style="height:40px;width:40px;" aria-label="basil\.jpg" role="img">/u);
    expect(text(html)).toBe("Photo Name Fern Basil");
  });

  it("is a field's picture: the picture icon and that it couldn't load, in its 160px box", async () => {
    const { default: AppField } = await import("../../src/components/apps/AppField.vue");
    const html = await failing(AppNode, { node: { type: "field", label: "Photo", value: "=data.one.photo" }, path: "content/0" }, [FERN.photo.path], { inside: AppField });
    expect(html).toMatch(tile(160));
    expect(html).toContain('<span class="app-picture-failed__words">This picture couldn\'t load.</span>');
    expect(html).not.toContain('aria-label="fern.jpg"');
    expect(text(html)).toBe("Photo This picture couldn't load.");
  });

  it("is a list's avatar: its item's letter in the 40px circle, named for the picture; the other item's picture stays", async () => {
    const node = { type: "list", rows: "=data.all", title: "=row.name", leading: { avatar: "=row.photo" } };
    const html = await failing(AppList, { node, path: "content/0" }, [FERN.photo.path]);
    expect(html).toMatch(/<span class="mb-text-15" role="img" aria-label="Picture that couldn't load: fern\.jpg">F<\/span>/u);
    expect(html).not.toContain('aria-label="fern.jpg"');
    expect(html).toMatch(/<div class="v-responsive v-img[^"]*" style="" aria-label="basil\.jpg" role="img">/u);
    expect(text(html)).toBe("F Fern Basil");
  });

  it("is an app's own picture on its tile: the app's set picture on its colour instead", async () => {
    const { default: AppTile } = await import("../../src/components/apps/AppTile.vue");
    const html = await failing(AppTile, { icon: "cart", color: "#1565C0", picture: "/files/apps/shop/tile.png", size: 40 }, [null]);
    expect(html).not.toContain("tile.png");
    expect(html).toMatch(/<i[^>]*class="[^"]*v-icon[^"]*"[^>]*style="[^"]*color:#FFFFFF/u);
  });

  it("is the home's logo in an app's bar: the app's tile in its place", async () => {
    const app = { name: "Shopping list", icon: "cart", color: "#1565C0", picture: null };
    const html = await failing(AppBarHeading, { app, logo: "/logo.png" }, [null], { call: "logoFailed" });
    expect(html).not.toContain("/logo.png");
    expect(html).toMatch(/<div class="v-avatar[^"]*"[^>]*style="background-color:#1565C0;width:28px;height:28px;"/u);
    expect(text(html)).toBe("Shopping list");
  });

  it("is the logo chosen in the home's look: the picture icon in the preview's 32px box, named as the logo", async () => {
    const { default: AppsLook } = await import("../../src/components/apps/AppsLook.vue");
    const app = createSSRApp({ render: () => h(AppsLook) });
    app.use(vuetifyFor());
    app.mixin({ serverPrefetch() {
      if (this.$.type !== AppsLook) return;
      Object.assign(this.$.setupState, { loading: false, canManage: true });
      this.$.setupState.draft.logo = "data:image/png;base64,bm90IGEgcGljdHVyZQ==";
      this.$.setupState.logoFailed();
    } });
    const html = (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+(?:-s)?/gu, "");
    const preview = html.slice(html.indexOf("apps-look__preview"));
    expect(preview).toMatch(/<div class="d-flex align-center ga-3 mb-4"><div class="app-picture-failed bg-surface-container-low rounded-sm" role="img" aria-label="Logo that couldn't load" style="width:32px;height:32px;"><i[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/i><!----><\/div><span>Your app<\/span><\/div>/u);
    expect(preview).not.toContain("v-img");
  });
});
