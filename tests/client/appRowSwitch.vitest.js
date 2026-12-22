import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import { attributes, rendered } from "./ssrRendered.js";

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

// An on/off setting is a switch at a list row's end (Material 3): it says the row's state, a flip saves at once (its
// `do`, run on the row, whose steps read the row to know which way it goes), and a snackbar says what happened with Undo
// (its `undo`, on the same row). The switch is its own 48dp target (the material layer's), named by the row's title, and
// a tap on the rest of the row opens it, never flips it.
const ROWS = [{ id: "1", name: "Reminders", on: true }, { id: "2", name: "Digest", on: false }];
const FLIP = [{ update: { record: "=row", set: { on: "=row.on != true" } } }];
const list = (extra = {}) => ({ type: "list", rows: "=data.all", title: "=row.name", trailing: { switch: { checked: "=row.on", do: FLIP, undo: FLIP } }, empty: "None.", ...extra });

/** Draws the list after `press` has done what the person did, then returns the page and the runtime's calls. */
async function drawn(node, press = () => {}, answer = { effects: [] }) {
  const run = vi.fn(async () => answer);
  const runtime = reactive({
    data: { all: ROWS },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: ROWS.length, capped: false } },
    screen: { content: [node], data: { all: { from: "settings" } } },
    showsPictures: true,
    run,
    filtering: () => [],
    referenced: (reference) => /^=data\.(\w+)$/u.exec(String(reference || ""))?.[1] ?? null,
    queryTable: () => null,
    rowScope: (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [] } }),
    evaluate: (setting, scope = {}) => {
      const key = /^=row\.(\w+)$/u.exec(String(setting))?.[1];
      return key ? scope.values?.row?.[key] : setting;
    }
  });
  const { html } = await rendered(AppList, { node, path: "content/0" }, press, { clientWidth: 1280, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } });
  return { html, run };
}
/** Each switch's input: its name and whether it is on. */
const switches = (html) => [...html.matchAll(/<div class="v-input [^"]*v-switch[^"]*"[\s\S]*?(<input[^>]*>)/gu)].map(([, input]) => ({ name: attributes(input)["aria-label"], on: "checked" in attributes(input) }));
/** The first switch's own classes, those of its control's wrapper (which takes its colour), and its input's role. */
const firstSwitch = (html) => {
  const [, own, wrapper, input] = /<div class="(v-input [^"]*v-switch[^"]*)"[\s\S]*?<div class="(v-selection-control__wrapper[^"]*)"[\s\S]*?(<input[^>]*>)/u.exec(html);
  return { own: own.split(/\s+/u), wrapper: wrapper.split(/\s+/u), role: attributes(input).role };
};
// Each row's line count, from its item's Vuetify class.
const rowLines = (html) => [...html.matchAll(/v-list-item--(one|two|three)-line[^"]*app-list__item|app-list__item[^"]*v-list-item--(one|two|three)-line/gu)].map((found) => found[1] || found[2]);
const words = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const snackbarText = (html) => words(/<div class="v-snackbar" data-open="true"[^>]*>[\s\S]*$/u.exec(html)?.[0] ?? "");

describe("a switch at a list row's end", () => {
  it("says each row's state, named by the row's title", async () => {
    expect(switches((await drawn(list())).html)).toEqual([{ name: "Reminders", on: true }, { name: "Digest", on: false }]);
  });

  it("names what it turns on with the row's title when it has a label", async () => {
    const node = list({ trailing: { switch: { label: "Email", checked: "=row.on", do: FLIP, undo: FLIP } } });
    expect(switches((await drawn(node)).html).map((entry) => entry.name)).toEqual(["Email: Reminders", "Email: Digest"]);
  });

  it("tells a screen reader it is a switch", async () => {
    expect(firstSwitch((await drawn(list())).html).role).toBe("switch");
  });

  it("is Material 3's switch: inset, in the primary colour when on", async () => {
    const { own, wrapper } = firstSwitch((await drawn(list())).html);
    expect([own.includes("v-switch--inset"), wrapper.includes("text-primary")]).toEqual([true, true]);
  });

  it("keeps a one-line row one line high: a compact control, its target still 48dp", async () => {
    const { html } = await drawn(list());
    expect([firstSwitch(html).own.includes("v-input--density-compact"), ...rowLines(html)]).toEqual([true, "one", "one"]);
  });

  it("runs its steps on the row at once when flipped, saying it itself", async () => {
    const { run } = await drawn(list(), (setup) => setup.flipSwitch(ROWS[1]));
    expect(run.mock.calls).toEqual([["content/0/trailing/switch/do", { row: "2", saysItself: true }]]);
  });

  it("then says what happened, with Undo", async () => {
    const { html } = await drawn(list(), (setup) => setup.flipSwitch(ROWS[1]));
    expect(snackbarText(html)).toBe("Turned on: Digest Undo");
  });

  it("says its own label, when it has one, in the snackbar", async () => {
    const node = list({ trailing: { switch: { label: "Email", checked: "=row.on", do: FLIP, undo: FLIP } } });
    const { html } = await drawn(node, (setup) => setup.flipSwitch(ROWS[0]));
    expect(snackbarText(html)).toBe("Email off: Reminders Undo");
  });

  it("runs its undo on the same row when Undo is pressed", async () => {
    const { run } = await drawn(list(), async (setup) => {
      await setup.flipSwitch(ROWS[1]);
      setup.undoLast();
    });
    expect(run).toHaveBeenLastCalledWith("content/0/trailing/switch/undo", { row: "2" });
  });

  it("is never flipped by a tap on the rest of the row, which opens it", async () => {
    const { run } = await drawn(list({ onOpen: [{ notify: "Opened" }] }), (setup) => setup.tapItem(ROWS[0]));
    expect(run.mock.calls).toEqual([["content/0/onOpen", { row: "1" }]]);
  });

  it("takes the place of the chevron at the row's end", async () => {
    const { html } = await drawn(list({ onOpen: [{ go: { screen: "setting" } }] }));
    expect(html).not.toContain("app-list__chevron");
  });
});
