import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A right-click menu (MercbotContextMenu.vue) as a screen reader and the keyboard meet it (docs/ui-style.md, "Menus"): a
// menu of menu items, opened at the pointer, so with no opener of its own; a submenu's row says it opens a menu, which
// is named by it; and a submenu of choices (a chat's Move to, chatMenus.js) marks the one that holds now with a tick,
// which a screen reader can't see: each choice is a menuitemradio, that one checked, the others not, and a row that is
// no choice (Create section) a menu item. Both have a menu's keys. Vuetify's menus are drawn in place, open, as a page
// shows them once opened.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: MercbotContextMenu } = await import("../../src/components/mercbot/MercbotContextMenu.vue");

const MOVE_TO = {
  title: "Move to",
  icon: "$driveFileMove",
  submenu: [
    { title: "Work", checked: true, run: () => {} },
    { title: "Unassigned", checked: false, run: () => {} },
    { divider: true },
    { title: "Create section", icon: "$createNewFolder", run: () => {} }
  ]
};
const ITEMS = [{ title: "Pin", icon: "$keepFilled", run: () => {} }, { divider: true }, MOVE_TO, { title: "Delete", icon: "$delete", danger: true, run: () => {} }];
const SUBMENU = [["menuitemradio", "Work", "true"], ["menuitemradio", "Unassigned", "false"], ["menuitem", "Create section"]];

/** The menu open with ITEMS: its HTML and what it drew. */
const opened = () => renderedWithPresses(MercbotContextMenu, { modelValue: true, items: ITEMS });

describe("a right-click menu", () => {
  it("is a menu of menu items, a submenu's held in it", async () => {
    expect(menusIn((await opened()).html)[0]).toEqual({
      name: undefined,
      opener: null,
      items: [["menuitem", "Pin"], ["menuitem", "Move to"], ...SUBMENU, ["menuitem", "Delete"]]
    });
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await opened()).drawn, 3)).toEqual(menuKeys(3));
  });
});

describe("a right-click menu's submenu of choices", () => {
  it("is a menu named by its row, which says it opens a menu; the choice that holds now checked, and no other", async () => {
    expect(menusIn((await opened()).html)[1]).toEqual({ name: "Move to", opener: ["menu", "false"], items: SUBMENU });
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await opened()).drawn, 3, 1)).toEqual(menuKeys(3));
  });
});
