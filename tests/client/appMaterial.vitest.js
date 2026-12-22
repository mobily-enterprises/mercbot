import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppList from "../../src/components/apps/AppList.vue";
import AppChips from "../../src/components/apps/AppChips.vue";
import AppNode from "../../src/components/apps/AppNode.vue";
import { itemTap, lineCount, opensScreen, tickPlace } from "../../src/components/apps/appListItems.js";
import { belowTop } from "../../src/components/apps/appNavigation.js";
import { rendered } from "./ssrRendered.js";

// On the server Vuetify's overlays render nothing: a dialog here renders its content in place, as it does once open.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h: render } = await import("vue");
  return {
    VDialog: defineComponent({
      name: "VDialog",
      props: { fullscreen: { type: Boolean, default: false } },
      setup: (props, { slots }) => () => render("div", { class: ["v-dialog", { "v-dialog--fullscreen": props.fullscreen }] }, slots.default?.())
    })
  };
});

// Screens that make sense (D-167): Material 3's list, a FAB, the full-screen dialog on a phone, and the app's bar
// below its top level.
const ROWS = [
  { id: "1", name: "Milk", aisle: "Dairy", qty: "2", done: false },
  { id: "2", name: "Bread", aisle: "Bakery", qty: "1", done: true },
  { id: "3", name: "Cheese", aisle: "Dairy", qty: "1", done: false }
];
/** A screen runtime as the parts read it: its rows, and formulas of the row read straight from the record. */
function screenRuntime(rows = ROWS) {
  return reactive({
    data: { all: rows },
    loading: new Set(),
    attention: {},
    lists: { all: { page: 1, sort: "", search: "", total: rows.length, capped: false } },
    dialogs: {},
    state: {},
    screen: { data: { all: { from: "items" } } },
    busy: { value: false },
    showsPictures: true,
    run: vi.fn(async () => ({ effects: [] })),
    // No screen value narrows its query: an empty list says its own words.
    filtering: () => [],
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
async function render(component, props, { runtime = screenRuntime(), width = 1280 } = {}) {
  return (await rendered(component, props, undefined, { clientWidth: width, clientHeight: 800, provide: { [APP_SCREEN_KEY]: runtime } })).html;
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
const checklist = { type: "list", rows: "=data.all", title: "=row.name", leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }], undo: [{ notify: "Not got" }] } } };

// A table's row that opens its record (`onRowClick`) is reached from the keyboard, as a list's item is: each such row
// takes focus; a table whose rows don't open has none to take.
describe("a table's rows that open", () => {
  const rowsOf = (html) => html.match(/<tr\b[^>]*>/gu).filter((row) => !row.includes("app-list-heading")).slice(1);

  it("each take focus, and none do in a table whose rows don't open", async () => {
    const opens = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }], onRowClick: [{ notify: "Open" }] }, path: "content/0" });
    expect(rowsOf(opens).map((row) => row.includes('tabindex="0"'))).toEqual([true, true, true]);
    const still = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }] }, path: "content/0" });
    expect(rowsOf(still).map((row) => row.includes("tabindex"))).toEqual([false, false, false]);
  });
});

// A swipe's button, for a mouse or keyboard (D-165), is an icon button named by the swipe's label, with it as its tooltip,
// at every width: Material 3's row actions are trailing icon buttons, never the same text button on every row. A swipe
// without an icon keeps its label as words.
describe("a swipe's button on each row", () => {
  const swipe = { label: "Remove", icon: "close", do: [{ notify: "Gone" }] };
  const buttonsOf = (html) => html.match(/<button\b[^>]*class="[^"]*app-swipe-button[^"]*"[^>]*>[\s\S]*?<\/button>/gu) || [];

  it("is an icon button named by its label on a wide screen too, in a list and in a table", async () => {
    const list = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", swipe }, path: "content/0" }, { width: 1280 });
    const table = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }], swipe }, path: "content/0" }, { width: 1280 });
    for (const html of [list, table]) {
      const buttons = buttonsOf(html);
      expect(buttons).toHaveLength(3);
      for (const button of buttons) expect(text(button)).toBe("");
    }
    // A row's button is named with its item, in a list (its title) and in a table (its first column's words, D-173).
    for (const html of [list, table]) expect(buttonsOf(html).map((button) => /aria-label="([^"]*)"/u.exec(button)?.[1])).toEqual(ROWS.map((row) => `Remove: ${row.name}`));
  });

  it("keeps its label as words when the swipe has no icon", async () => {
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", swipe: { label: "Remove", do: swipe.do } }, path: "content/0" }, { width: 390 });
    expect(buttonsOf(html).map((button) => text(button))).toEqual(["Remove", "Remove", "Remove"]);
  });
});

// While a tap's steps run, its control stays where the keyboard is (JSKIT's Material 3 guide: pending, not disabled): a
// focused control that turns disabled drops focus to the page, so a keyboard user ticking down a checklist, choosing from
// an item's menu or picking chips would start again from the top after each one. v-pending marks it unavailable instead.
describe("a list's controls while a tap's steps run", () => {
  const busy = () => Object.assign(screenRuntime(), { busy: { value: true } });
  // The inputs and buttons rendered with the disabled attribute itself (not a class naming it).
  const disabledOf = (html) => (html.match(/<(input|button)\b[^>]*\sdisabled(=""|(?=[\s/>]))[^>]*>/gu) || []);

  it("keep the checkbox, the trailing button, the menu and the swipe's button focusable", async () => {
    const node = { ...checklist, trailing: { menu: [{ label: "Remove", icon: "close", do: [{ notify: "Gone" }] }] }, swipe: { label: "Remove", icon: "close", do: [{ notify: "Gone" }] } };
    expect(disabledOf(await render(AppList, { node, path: "content/0" }, { runtime: busy() }))).toEqual([]);
    const button = { ...checklist, trailing: { button: { label: "Remove", icon: "close", do: [{ notify: "Gone" }] } } };
    expect(disabledOf(await render(AppList, { node: button, path: "content/0" }, { runtime: busy() }))).toEqual([]);
  });

  it("keep the chips and the FAB focusable", async () => {
    const chips = { type: "chips", rows: "=data.all", label: "=row.name", selected: "=row.done", do: [{ notify: "Picked" }] };
    expect(disabledOf(await render(AppChips, { node: chips, path: "content/0" }, { runtime: busy() }))).toEqual([]);
    expect(await render(AppChips, { node: chips, path: "content/0" }, { runtime: busy() })).not.toContain("v-chip--disabled");
    const fab = await render(AppNode, { node: { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] }, path: "content/1" }, { runtime: busy() });
    expect(disabledOf(fab)).toEqual([]);
  });

  it("still disable a ticked box that has no way to untick", async () => {
    const once = { ...checklist, leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }] } } };
    expect(disabledOf(await render(AppList, { node: once, path: "content/0" }))).toHaveLength(1);
  });
});

describe("a list's items", () => {
  it("have one, two or three lines by what the list gives", async () => {
    expect([lineCount({ title: "=row.name" }), lineCount({ title: "=row.name", supporting: "=row.aisle" }), lineCount({ overline: "=row.aisle", title: "=row.name", supporting: "=row.qty" })])
      .toEqual(["one", "two", "three"]);
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", overline: "=row.aisle", title: "=row.name", supporting: "=row.qty" }, path: "content/0" });
    expect(html).toContain("v-list--three-line");
    expect(text(html)).toBe("Dairy Milk 2 Bakery Bread 1 Dairy Cheese 1");
  });

  // To-dos' "2 subtasks" overline (bug 55): a row whose overline says nothing is a line shorter, not a three-line row
  // with an empty first line.
  it("count an overline only on the rows it says something on", async () => {
    const rows = [{ id: "1", name: "Milk", aisle: "Dairy", qty: "2" }, { id: "2", name: "Bread", aisle: "", qty: "1" }];
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", overline: "=row.aisle", title: "=row.name", supporting: "=row.qty" }, path: "content/0" }, { runtime: screenRuntime(rows) });
    expect([...html.matchAll(/v-list-item--(\w+)-line/gu)].map((found) => found[1])).toEqual(["three", "two"]);
  });

  it("put a checkbox's tick apart from the item's open: a tick runs the checkbox's steps, a tap on the item opens it", async () => {
    const both = { ...checklist, onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    expect(itemTap(both)).toBe("open");
    expect([tickPlace(both, false), tickPlace(both, true)]).toEqual(["leading/checkbox/do", "leading/checkbox/undo"]);
    // The checkbox is its own target, before the item's words, named for what it does.
    const html = await render(AppList, { node: both, path: "content/0" });
    expect(html.match(/class="app-list__checkbox"/gu)).toHaveLength(3);
    expect(html).toContain('aria-label="Tick Milk"');
    expect(html).toContain('aria-label="Untick Bread"');
    expect(html.indexOf("app-list__checkbox")).toBeLessThan(html.indexOf("app-list__title"));
  });

  it("in a checklist without an open, tick when tapped; a ticked box without undo steps stays ticked", () => {
    expect(itemTap(checklist)).toBe("tick");
    const once = { ...checklist, leading: { checkbox: { checked: "=row.done", do: [{ notify: "Got it" }] } } };
    expect(tickPlace(once, true)).toBe(null);
    expect(itemTap({ type: "list", rows: "=data.all", title: "=row.name" })).toBe(null);
  });

  it("end in a chevron when opening one goes to a screen, and not when it only runs a script", async () => {
    const opens = { type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    const runs = { ...opens, onOpen: [{ runScript: { script: "bought", input: { id: "=row.id" } } }] };
    expect([opensScreen(opens), opensScreen(runs)]).toEqual([true, false]);
    expect((await render(AppList, { node: opens, path: "content/0" })).match(/app-list__chevron/gu)).toHaveLength(3);
    expect(await render(AppList, { node: runs, path: "content/0" })).not.toContain("app-list__chevron");
  });

  // At 1400 a list's rows were 944px wide, their words ending near x 470 and their actions at 995: a row stops at 840px,
  // so its actions stay near its words.
  it("stop at 840px wide, so a row's actions stay near its words", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../../src/components/apps/AppList.vue", import.meta.url), "utf8");
    expect(/\.app-list__items \{([^}]*)\}/u.exec(source)?.[1].replace(/\s+/gu, " ").trim()).toBe("position: relative; max-width: 840px;");
  });

  // A row's trailing end holds one kind of thing (Material 3): its actions, or the chevron saying a tap opens it. Beside
  // a button, a menu or a swipe's button the chevron only crowds the words (at 390 they wrapped to three lines); the row
  // still opens on a tap.
  it("end in no chevron when the row has its own actions", async () => {
    const opens = { type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] };
    for (const extra of [{ trailing: { button: { label: "Add", icon: "add", do: [{ notify: "Added" }] } } }, { trailing: { menu: [{ label: "Rename", do: [{ notify: "Hi" }] }] } }, { swipe: { label: "Remove", icon: "close", do: [{ notify: "Gone" }] } }]) {
      expect(await render(AppList, { node: { ...opens, ...extra }, path: "content/0" })).not.toContain("app-list__chevron");
    }
    expect((await render(AppList, { node: { ...opens, trailing: { text: "=row.name" } }, path: "content/0" })).match(/app-list__chevron/gu)).toHaveLength(3);
  });

  it("sit under a heading for each value of groupBy, in the order of their first rows", async () => {
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", groupBy: "=row.aisle" }, path: "content/0" });
    expect(html.match(/<div class="v-list-subheader\b/gu)).toHaveLength(2);
    expect(text(html)).toBe("Dairy Milk Cheese Bakery Bread");
  });

  it("put the items whose groupBy field is empty last, under Other, never under a dash", async () => {
    const runtime = screenRuntime([{ id: "1", name: "Milk", aisle: "Dairy" }, { id: "2", name: "Oat milk", aisle: null }, { id: "3", name: "Cheese", aisle: "Dairy" }]);
    runtime.rowScope = (_rows, record) => ({ variables: {}, values: { row: record }, record, table: { fields: [{ key: "aisle", type: "text" }] } });
    const html = await render(AppList, { node: { type: "list", rows: "=data.all", title: "=row.name", groupBy: "=row.aisle" }, path: "content/0" }, { runtime });
    expect(text(html)).toBe("Dairy Milk Cheese Other Oat milk");
  });
});

describe("an empty list or table", () => {
  it("shows an icon and the part's own words, else Nothing here yet.", async () => {
    const own = await render(AppList, { node: { ...checklist, empty: "Nothing to buy." }, path: "content/0" }, { runtime: screenRuntime([]) });
    expect(own).toContain("app-empty");
    expect(own).toContain("v-icon");
    expect(text(own)).toBe("Nothing to buy.");
    const table = await render(AppNode, { node: { type: "table", rows: "=data.all", columns: [{ label: "Item", value: "=row.name" }] }, path: "content/0" }, { runtime: screenRuntime([]) });
    expect(table).toContain("app-empty");
    expect(text(table)).toBe("Item Nothing here yet.");
  });
});

describe("a FAB", () => {
  it("is an extended FAB with its icon and words", async () => {
    const html = await render(AppNode, { node: { type: "fab", label: "Add an item", icon: "add", do: [{ openDialog: "add" }] }, path: "content/1" });
    expect(html).toContain("app-fab");
    expect(html).toContain("v-fab");
    expect(html).toContain("v-btn--variant-elevated");
    expect(text(html)).toBe("Add an item");
  });
});

describe("a dialog holding a form", () => {
  const dialog = {
    type: "dialog",
    key: "add",
    title: "Add an item",
    content: [{ type: "form", table: "items", fields: ["name", "aisle", "note"], buttons: [{ type: "button", label: "Add", emphasis: "primary", do: [{ notify: "Added" }] }, { type: "button", label: "Later", do: [{ closeDialog: "add" }] }] }]
  };
  // The form's fields aren't drawn (filesOnNew is off, and the fields' table has none the form can show), so the dialog's
  // own anatomy is what's read; how many it lists, and their types, decide whether it fills a phone's screen.
  const FIELDS = [{ key: "name", type: "text", label: "Name" }, { key: "aisle", type: "text", label: "Aisle" }, { key: "note", type: "text", label: "Note" }, { key: "photo", type: "image", label: "Photo" }];
  const runtime = () => Object.assign(screenRuntime(), { dialogs: { "dialog:add": true }, tableNamed: () => ({ key: "items", fields: FIELDS }), forms: new Map(), filesOnNew: false, attachesFiles: false });
  const withFields = (fields, extra = []) => ({ ...dialog, content: [{ ...dialog.content[0], fields }, ...extra] });

  it("fills a phone's screen, with Close, its title and the form's main action in a top bar", async () => {
    const html = await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width: 390 });
    expect(html).toContain("v-dialog--fullscreen");
    const bar = html.slice(html.indexOf("app-dialog__bar"), html.indexOf("</header>"));
    expect(bar).toContain('aria-label="Close"');
    expect(text(`<${bar}`)).toBe("Add an item Add");
    // The main action left the form's own row; the other button stays there.
    expect(text(html.slice(html.indexOf("</header>")))).toBe("Name Name Aisle Aisle Note Note Later");
  });

  // Material 3 keeps the full-screen dialog for long or complex forms: more than two fields, a file or picture, or line
  // items. A short form on a phone is the basic dialog, Cancel and its main action at its foot, held clear of the keyboard.
  it("is a basic dialog on a phone when its form has two fields, its actions at its foot, kept clear of the keyboard", async () => {
    const html = await render(AppNode, { node: withFields(["name", "aisle"]), path: "content/2" }, { runtime: runtime(), width: 390 });
    expect(html).not.toContain("v-dialog--fullscreen");
    expect(html).not.toContain("app-dialog__bar");
    const foot = html.slice(html.indexOf('class="app-dialog__actions"'));
    expect([...foot.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gu)].map(([, inside]) => text(inside))).toEqual(["Cancel", "Add"]);
    expect(html).toMatch(/<div class="v-card[^"]*app-dialog__card[^"]*app-dialog__card--keyboard/u);
  });

  it("fills a phone's screen for more than two fields, a picture field or line items", async () => {
    const lines = { type: "lines", record: "=data.order", table: "lines", link: "order", columns: [], fields: [] };
    for (const node of [withFields(["name", "aisle", "note"]), withFields(["photo"]), withFields(["name"], [lines])]) {
      expect(await render(AppNode, { node, path: "content/2" }, { runtime: runtime(), width: 390 })).toContain("v-dialog--fullscreen");
    }
  });

  // A long form in a basic dialog keeps its actions in sight (UI pass, the templates' review: at 1280 by 800 Cancel and
  // Add ran below the window): its title and actions stay and its content scrolls between them, on a phone and wider.
  it("keeps its title and actions in sight on a wider screen, its content scrolling between them", async () => {
    const html = await render(AppNode, { node: withFields(["name", "aisle", "note", "photo"]), path: "content/2" }, { runtime: runtime(), width: 1280 });
    expect([/<div class="v-card[^"]*app-dialog__card[^"]*app-dialog__card--scrolls/u.test(html), html.includes("app-dialog__card--keyboard")]).toEqual([true, false]);
  });

  it("never fills a wider screen, however long its form", async () => {
    expect(await render(AppNode, { node: withFields(["name", "aisle", "note", "photo"]), path: "content/2" }, { runtime: runtime(), width: 800 })).not.toContain("v-dialog--fullscreen");
  });

  // While steps run, the bar's main action is pending, never disabled (D-170's pending, not disabled): it doesn't fade to
  // 38% for the moment the steps take, and keeps the keyboard's place. The form offers it to the dialog's bar.
  it("offers the bar its main action as pending, not disabled, while steps run", async () => {
    const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
    const { APP_DIALOG_KEY } = await import("../../src/components/apps/screenKeys.js");
    let offered = null;
    await rendered(AppForm, { node: dialog.content[0], path: "content/2/content/0" }, undefined, {
      clientWidth: 390,
      clientHeight: 800,
      provide: { [APP_SCREEN_KEY]: Object.assign(runtime(), { busy: { value: true } }), [APP_DIALOG_KEY]: { fullscreen: { value: true }, offer: (next) => { offered = next; } } }
    });
    expect([offered?.label, offered?.disabled, offered?.pending]).toEqual(["Add", false, true]);
  });

  // A second form in the dialog with no main action of its own (a picture beside the title, saved as it changes) offers
  // nothing, and so never takes back the main action the first form offered: the dialog's foot keeps it.
  it("a form with no main action never takes back another form's offer", async () => {
    const { default: AppForm } = await import("../../src/components/apps/AppForm.vue");
    const { APP_DIALOG_KEY } = await import("../../src/components/apps/screenKeys.js");
    const offers = [];
    await rendered(AppForm, { node: { ...dialog.content[0], buttons: [] }, path: "content/2/content/1" }, undefined, {
      clientWidth: 1280,
      clientHeight: 800,
      provide: { [APP_SCREEN_KEY]: runtime(), [APP_DIALOG_KEY]: { fullscreen: { value: false }, takesMain: { value: true }, offer: (next) => offers.push(next) } }
    });
    expect(offers).toEqual([]);
  });

  // D-170: wider, Material 3's basic dialog in Mercbot's frame: its title, the form, and at its foot on the right the text
  // actions Cancel then the form's main one; the form's other buttons stay in its own row.
  it("is a basic dialog on a wider screen, with Cancel then the form's main action at its foot", async () => {
    const html = await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width: 1280 });
    expect(html).not.toContain("v-dialog--fullscreen");
    expect(html).not.toContain("app-dialog__bar");
    expect(html).toMatch(/<h2 class="app-dialog__headline mb-text-22"[^>]*>Add an item<\/h2>/u);
    const foot = html.slice(html.indexOf('class="app-dialog__actions"'));
    expect([...foot.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gu)].map(([, attributes, inside]) => `${text(inside)}${attributes.includes("v-btn--variant-text") ? " (text)" : ""}`))
      .toEqual(["Cancel (text)", "Add (text)"]);
    expect(text(html.slice(0, html.lastIndexOf("<", html.indexOf('class="app-dialog__actions"'))))).toBe("Add an item Name Name Aisle Aisle Note Note Later");
  });

  it("has Mercbot's dialog frame on a wider screen: 16px corners and 24px in", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../../src/components/apps/AppDialog.vue", import.meta.url), "utf8");
    const card = /\.app-dialog__card \{([^}]*)\}/u.exec(source)?.[1] ?? "";
    expect(card).toContain("border-radius: 16px;");
    expect(card).toContain("padding: 24px;");
    const html = await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width: 1280 });
    expect(html).toMatch(/<div class="v-card[^"]*app-dialog__card/u);
  });

  // Material 3's dialogs put a form's fields straight on the dialog's surface: no card of the form's own (tinted, rounded,
  // inset) inside the dialog's, full screen or not. On a screen the form keeps its card.
  it("puts the form's fields straight on the dialog, without a card of its own", async () => {
    const formCard = (html) => /<div class="([^"]*\bapp-form\b[^"]*)"/u.exec(html)?.[1].split(" ") ?? [];
    for (const width of [390, 1280]) {
      const card = formCard(await render(AppNode, { node: dialog, path: "content/2" }, { runtime: runtime(), width }));
      expect(card).toContain("v-card--variant-text");
      expect(card).not.toContain("pa-4");
      // Room for a field's floating label, which the card would otherwise clip, and the surface's own text colour (not
      // the card's background role turned into text by the text variant).
      expect(card).toContain("app-form--in-dialog");
      expect(card).toContain("text-on-surface");
      expect(card.filter((name) => name.startsWith("text-surface"))).toEqual([]);
    }
    const onScreen = formCard(await render(AppNode, { node: dialog.content[0], path: "content/0" }, { runtime: runtime() }));
    expect(onScreen).toContain("pa-4");
    expect(onScreen).not.toContain("v-card--variant-text");
  });
});

describe("an app's bar below its top level", () => {
  const definition = {
    home: "list",
    navigation: { items: [{ screen: "list" }, { screen: "items", settings: true }] },
    screens: { list: {}, items: {}, item: { params: { id: { type: "string" } }, parent: "items" }, note: {} }
  };

  it("is the shell's Up on any screen but the app's first and its everyday navigation's: Settings ones too (D-168)", () => {
    expect(["list", "items", "item", "note"].map((key) => belowTop(definition, key))).toEqual([false, true, true, true]);
  });
});

