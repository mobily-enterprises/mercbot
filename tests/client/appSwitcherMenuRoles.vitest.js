import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// An open app's menu in the bar (MercbotAppSwitcher.vue, D-202), opened by a press and hold, a right click or Shift+F10,
// is a menu to a screen reader and from the keyboard as it is to the eye (docs/ui-style.md, "Menus"): named by its app,
// its choices menu items, with a menu's keys. It opens at the app's button, so it has no opener of its own. Vuetify's
// menus are drawn in place, open, as a page shows them once opened.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: MercbotAppSwitcher } = await import("../../src/components/mercbot/MercbotAppSwitcher.vue");

const PETS = { slug: "pets", name: "Pet care", icon: "pets", color: "teal", picture: "", path: "/apps/pets" };

/** The bar with Pet care's menu open, on a computer or a phone: its HTML and what it drew. */
function menuOpen(computer) {
  return renderedWithPresses(MercbotAppSwitcher, { apps: [PETS], active: "", live: ["pets"], homeBase: "/w/home", computer }, {
    drive: (setup) => { setup.appMenu = { open: true, app: PETS, target: null }; }
  });
}

describe("an open app's menu in the bar", () => {
  it("on a computer, is a menu named by its app, with Keep beside the chats and Close app as its items", async () => {
    expect(menusIn((await menuOpen(true)).html)).toEqual([
      { name: "Pet care", opener: null, items: [["menuitem", "Keep beside the chats"], ["menuitem", "Close app"]] }
    ]);
  });

  it("on a phone, is a menu named by its app, with Close app as its item", async () => {
    expect(menusIn((await menuOpen(false)).html)).toEqual([{ name: "Pet care", opener: null, items: [["menuitem", "Close app"]] }]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await menuOpen(true)).drawn, 2)).toEqual(menuKeys(2));
  });
});
