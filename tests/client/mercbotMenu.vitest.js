import { h } from "vue";
import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// The one menu of Mercbot's screens (MercbotMenu.vue, docs/ui-style.md "Menus"), as a screen reader and the keyboard
// meet it: its opener says it opens a menu and whether it's open, the menu is named by its opener (or, at a target, by
// its label), and its keys are WAI-ARIA's menu button pattern's. Vuetify's menu is drawn in place, open, beside the
// opener Vuetify's own menu draws; the page and its elements are stand-ins.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: MercbotMenu } = await import("../../src/components/mercbot/MercbotMenu.vue");

const ITEMS = ["Rename", "Move", "Delete"];

/** A menu of ITEMS opened from a button named Things (or, with `label`, at a target), `open` or not. */
function things({ open = false, label = "", onUpdate = () => {} } = {}) {
  const host = {
    render: () => h(MercbotMenu, { modelValue: open, label, "onUpdate:modelValue": onUpdate }, {
      ...(label ? {} : { activator: ({ props }) => h("button", props, "Things") }),
      default: ({ menu }) => h("div", menu, ITEMS.map((item) => h("div", { role: "menuitem" }, item)))
    })
  };
  return renderedWithPresses(host);
}

describe("a menu's opener", () => {
  it("says it opens a menu, not open", async () => {
    expect(menusIn((await things()).html)[0].opener).toEqual(["menu", "false"]);
  });

  it("says the menu is open while it is", async () => {
    expect(menusIn((await things({ open: true })).html)[0].opener).toEqual(["menu", "true"]);
  });
});

describe("a menu", () => {
  it("is named by its opener, its items menu items", async () => {
    expect(menusIn((await things()).html)).toEqual([
      { name: "Things", opener: ["menu", "false"], items: [["menuitem", "Rename"], ["menuitem", "Move"], ["menuitem", "Delete"]] }
    ]);
  });

  it("opened at a target, with no opener, is named by its label", async () => {
    expect(menusIn((await things({ label: "Message actions" })).html).map((menu) => menu.name)).toEqual(["Message actions"]);
  });
});

describe("a menu's keys", () => {
  it("move with the arrows, wrapping, Home and End, and leave with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await things({ open: true })).drawn, 3)).toEqual(menuKeys(3));
  });

  /** The menu's keydown listener and a stand-in page: items that take the focus but for those named in `cannot`. */
  async function pressed({ cannot = [] } = {}) {
    const { drawn } = await things({ open: true });
    const menu = drawn.find((each) => each.name === "MercbotMenu").setup.menu;
    const page = { activeElement: null, getElementById: () => null };
    const items = ITEMS.map((label) => ({ label, focus() { if (!cannot.includes(label)) page.activeElement = this; }, contains(other) { return other === this; } }));
    const list = { label: "the menu", tagName: "DIV", querySelectorAll: () => items, contains: (other) => other === list || items.includes(other) };
    vi.stubGlobal("document", page);
    return (key, from, modifiers = {}) => {
      page.activeElement = from === undefined ? list : items[ITEMS.indexOf(from)];
      const event = { key, target: page.activeElement, currentTarget: list, preventDefault() {}, stopImmediatePropagation() {}, ...modifiers };
      menu.onKeydownCapture(event);
      return page.activeElement.label;
    };
  }

  it("pass over an item that can't take the focus", async () => {
    const press = await pressed({ cannot: ["Move"] });
    expect([press("ArrowDown", "Rename"), press("ArrowUp", "Delete")]).toEqual(["Delete", "Rename"]);
  });

  it("go to the first item with Down, and the last with Up, from the menu itself", async () => {
    const press = await pressed();
    expect([press("ArrowDown"), press("ArrowUp")]).toEqual(["Rename", "Delete"]);
  });

  it("leave a press with Ctrl, Alt or Meta, and one in a field, to the page", async () => {
    const press = await pressed();
    expect([
      press("ArrowDown", "Rename", { ctrlKey: true }),
      press("ArrowDown", "Rename", { altKey: true }),
      press("ArrowDown", "Rename", { metaKey: true }),
      press("End", "Rename", { target: { tagName: "INPUT" } })
    ]).toEqual(["Rename", "Rename", "Rename", "Rename"]);
  });

  it("pick a link row at Space, as Enter does, which Vuetify's row doesn't", async () => {
    const press = await pressed();
    const clicked = [];
    const link = { tagName: "A", click: () => clicked.push("Download a copy") };
    expect([press(" ", "Rename", { target: link }), clicked]).toEqual(["Rename", ["Download a copy"]]);
  });

  it("close the menu at Tab", async () => {
    const closed = [];
    const { drawn } = await things({ open: true, onUpdate: (value) => closed.push(value) });
    vi.stubGlobal("document", { activeElement: null, getElementById: () => null });
    drawn.find((each) => each.name === "MercbotMenu").setup.menu.onKeydownCapture({ key: "Tab", stopImmediatePropagation() {} });
    expect(closed).toEqual([false]);
  });
});

describe("Down and Up on a menu's opener", () => {
  /** What Down or Up on the opener of a menu `open` or not does: whether the menu was asked to open, and the key taken. */
  async function onOpener(key, open = false) {
    const opened = [];
    const { drawn } = await things({ open, onUpdate: (value) => opened.push(value) });
    const event = { key, taken: [], preventDefault() { this.taken.push("browser"); }, stopImmediatePropagation() { this.taken.push("Vuetify"); } };
    drawn.find((each) => each.name === "MercbotMenu").setup.openerProps({}).onKeydown(event);
    return { opened, taken: event.taken };
  }

  it("open the menu, the key taken from the browser and from Vuetify's own", async () => {
    expect([await onOpener("ArrowDown"), await onOpener("ArrowUp")]).toEqual([
      { opened: [true], taken: ["browser", "Vuetify"] },
      { opened: [true], taken: ["browser", "Vuetify"] }
    ]);
  });

  it("leave another key to the opener", async () => {
    expect(await onOpener("Enter")).toEqual({ opened: [], taken: [] });
  });
});
