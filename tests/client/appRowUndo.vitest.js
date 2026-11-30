import { createSSRApp, h, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";

// A snackbar renders what it holds while it is open, as it does in the page (an overlay renders nothing on the server).
vi.mock("vuetify/components/VSnackbar", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VSnackbar: defineComponent({
      name: "VSnackbar",
      inheritAttrs: false,
      props: { modelValue: Boolean },
      setup: (props, { slots }) => () => render("div", { class: "v-snackbar", "data-open": String(props.modelValue) }, props.modelValue ? [slots.default?.(), slots.actions?.()] : [])
    })
  };
});

// A trailing row button that changes things by a script has its Undo (D-171, D-176): one snackbar says what happened,
// with the steps' own notify when they give one, and Undo runs the button's `undo` on the same row. The frame's snackbar
// never says the notify as well, so there are never two.
const ROW = { id: "1", name: "Fern" };
const WATER = [{ runScript: { script: "watered", input: { id: "=row.id" } } }, { notify: "Fern watered" }];
const UNWATER = [{ runScript: { script: "undo_water", input: { id: "=row.id" } } }];
const list = (extra = {}) => ({ type: "list", rows: "=data.all", title: "=row.name", ...extra });
const button = (extra = {}) => ({ label: "Watered", icon: "done", do: WATER, ...extra });

/** Presses what the list's `press` names on its one row, then returns the page and the runtime's calls. */
async function pressed(node, press, answer = { effects: [{ notify: "Fern watered" }] }) {
  const run = vi.fn(async () => answer);
  const runtime = reactive({
    data: { all: [ROW] },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: 1, capped: false } },
    screen: { content: [node], data: { all: { from: "plants" } } },
    showsPictures: true,
    run,
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  const app = createSSRApp({ render: () => h(AppList, { node, path: "content/0" }) });
  app.provide(APP_SCREEN_KEY, runtime);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 390, clientHeight: 800 } }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== AppList) return;
      await press(this.$.setupState);
    }
  });
  const html = await renderToString(app);
  return { html, run };
}
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const snackbarText = (html) => words(/<div class="v-snackbar" data-open="true"[^>]*>[\s\S]*$/u.exec(html)?.[0] ?? "");

describe("a trailing row button with undo steps", () => {
  const node = list({ trailing: { button: button({ undo: UNWATER }) } });

  it("opens one snackbar with the steps' own notify and Undo, and says the notify nowhere else", async () => {
    const { html, run } = await pressed(node, (setup) => setup.pressButton(ROW));
    expect(snackbarText(html)).toBe("Fern watered Undo");
    expect(html.match(/class="v-snackbar"/gu)).toHaveLength(1);
    // The frame's own snackbar is told to leave the notify to this one.
    expect(run).toHaveBeenCalledWith("content/0/trailing/button/do", { row: "1", saysItself: true });
  });

  it("says the action and its item when the steps give no notify", async () => {
    const { html } = await pressed(node, (setup) => setup.pressButton(ROW), { effects: [] });
    expect(snackbarText(html)).toBe("Watered: Fern Undo");
  });

  it("runs its undo steps on the same row when Undo is pressed, and closes the snackbar", async () => {
    const { html, run } = await pressed(node, async (setup) => {
      await setup.pressButton(ROW);
      setup.undoLast();
    });
    expect(run).toHaveBeenLastCalledWith("content/0/trailing/button/undo", { row: "1" });
    expect(html).toContain('data-open="false"');
  });

  it("opens nothing when its steps didn't run", async () => {
    const { html } = await pressed(node, (setup) => setup.pressButton(ROW), false);
    expect(html).toContain('data-open="false"');
  });
});

describe("a trailing row button without undo steps", () => {
  const node = list({ trailing: { button: button() } });

  it("opens no snackbar of its own, leaving its notify to the frame's", async () => {
    const { html, run } = await pressed(node, (setup) => setup.pressButton(ROW));
    expect(html).not.toContain("v-snackbar");
    expect(run).toHaveBeenCalledWith("content/0/trailing/button/do", { row: "1", saysItself: false });
  });
});

describe("a list with a swipe that can't be undone beside a button that can", () => {
  const node = list({ swipe: { label: "Remove", do: [{ notify: "Removed" }] }, trailing: { button: button({ undo: UNWATER }) } });

  it("shows the swipe's snackbar without an Undo that does nothing", async () => {
    const { html } = await pressed(node, (setup) => setup.swipeRow(ROW), { effects: [{ notify: "Removed" }] });
    expect(snackbarText(html)).toBe("Removed");
  });
});
