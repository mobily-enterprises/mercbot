import { defineComponent, h, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNode from "../../src/components/apps/AppNode.vue";
import AppTheme from "../../src/components/apps/AppTheme.vue";
import { rendered } from "./ssrRendered.js";

// An app's buttons in Material 3's styles and size: a button's `emphasis` picks filled ("primary"), tonal ("secondary")
// or text ("subtle", and a button that says none); every app button keeps Material 3's 40px with its 48px target, whatever
// the look's density; and a card's buttons are full size, never Vuetify's small 28px.
const screenRuntime = () => reactive({
  data: { all: [{ id: 1, name: "Fern" }] },
  loading: new Set(),
  attention: {},
  lists: { all: { page: 1, sort: "", search: "", total: 1, capped: false } },
  screen: { data: { all: { from: "plants" } } },
  busy: { value: false },
  run: vi.fn(async () => ({ effects: [] })),
  filtering: () => [],
  referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
  queryTable: () => null,
  rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
  evaluate: (setting, scope = {}) => {
    const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
    return key ? scope.values?.row?.[key] : setting;
  }
});
const draw = async (node) => (await rendered(AppNode, { node, path: "content/0" }, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: screenRuntime() } })).html;
/** The classes of the first button drawn. */
const buttonClasses = (html) => /<button\b[^>]*class="([^"]*\bv-btn\b[^"]*)"/u.exec(html)?.[1].split(" ") ?? [];
const styleOf = async (emphasis) => {
  const classes = buttonClasses(await draw({ type: "button", label: "Go", ...(emphasis ? { emphasis } : {}), do: [{ notify: "Gone" }] }));
  return [classes.find((name) => name.startsWith("v-btn--variant-")), classes.includes("bg-primary")];
};

describe("a button's emphasis", () => {
  it("primary is a filled button in the primary colour", async () => {
    expect(await styleOf("primary")).toEqual(["v-btn--variant-flat", true]);
  });

  it("secondary is a tonal button", async () => {
    expect(await styleOf("secondary")).toEqual(["v-btn--variant-tonal", false]);
  });

  it("secondary is in the secondary colour, which JSKIT's tonal draws as Material 3's secondary-container and its on-colour", async () => {
    const classes = buttonClasses(await draw({ type: "button", label: "Go", emphasis: "secondary", do: [{ notify: "Gone" }] }));
    expect(classes.filter((name) => /^text-(primary|secondary)$/u.test(name))).toEqual(["text-secondary"]);
  });

  it("subtle is a text button", async () => {
    expect(await styleOf("subtle")).toEqual(["v-btn--variant-text", false]);
  });

  it("none is a text button", async () => {
    expect(await styleOf(undefined)).toEqual(["v-btn--variant-text", false]);
  });
});

describe("an app's buttons", () => {
  it("keep Material 3's 40px with its 48px target in a compact look, the look's density left to its fields and lists", async () => {
    const compact = defineComponent({ setup: () => () => h(AppTheme, { theme: { density: "compact" } }, () => h(AppNode, { node: { type: "button", label: "Water", do: [] }, path: "content/0" })) });
    const html = (await rendered(compact, {}, undefined, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: screenRuntime() } })).html;
    expect(buttonClasses(html)).toContain("v-btn--density-default");
  });
});

describe("a card's buttons", () => {
  it("are full size, never small", async () => {
    const node = { type: "cards", rows: "=data.all", title: "=row.name", empty: "No plants yet.", actions: [{ label: "Water", do: [{ notify: "Watered" }] }] };
    const html = await draw(node);
    const water = /<button\b[^>]*aria-label="Water: Fern"[^>]*>/u.exec(html)?.[0] ?? "";
    expect([water.includes("v-btn--size-default"), water.includes("v-btn--size-small")]).toEqual([true, false]);
  });
});
