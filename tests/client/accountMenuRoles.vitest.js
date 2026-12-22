import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { elements, wordsIn } from "./ssrRendered.js";

// The account menu (MercbotAccountMenu.vue, D-16) as a screen reader and the keyboard meet it (docs/ui-style.md,
// "Menus"): the account button opens a menu named by it, each row a menu item. On a computer Spending and Help and
// support each open a menu beside their row, named by it: Spending's box (MercbotSpendingBox.vue) with See spending,
// Help and support with its five items. On a phone both are in the menu itself: Spending's row says the month's figure,
// an item that can't be chosen, over its box, a group named Spending; Help and support's items open under their row, a
// group named by it (MercbotInlineSubmenu.vue). Vuetify's menus are drawn in place, open; the month's spending is a
// stand-in that never answers.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async (original) => {
  const { ref } = await import("vue");
  display.width = ref(1280);
  return { ...(await original()), useDisplay: () => ({ width: display.width }) };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => ({
  ...(await original()),
  accountApi: { usage: () => new Promise(() => {}) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const { default: MercbotInlineSubmenu } = await import("../../src/components/mercbot/MercbotInlineSubmenu.vue");

const HELP = ["Help centre", "Take the apps tour", "Keyboard shortcuts", "About Mercbot"];

/** The account menu open at `width`, the month's spending still on its way: its HTML and what it drew. */
async function opened(width) {
  display.width.value = width;
  return renderedWithPresses(MercbotAccountMenu, { displayName: "Anna Rossi", initials: "AR" }, {
    clientWidth: width,
    drive: async (setup) => {
      setup.setMenuOpen(true);
      await promiseSteps();
    }
  });
}

/** A menu's name and items, the items of the menus inside it left out (the test draws every menu in place). */
const own = (menus) => menus.map(({ name, opener, items }, index) => ({
  name, opener, items: index === 0 ? items.filter(([, words]) => !["See spending", ...HELP].includes(words)) : items
}));

describe("the account menu on a computer", () => {
  it("is a menu named by the account button, open, each row a menu item, Spending and Help and support opening menus beside them", async () => {
    const { html } = await opened(1280);
    expect(own(menusIn(html))).toEqual([
      { name: "Anna Rossi", opener: ["menu", "true"], items: [["menuitem", "Spending"], ["menuitem", "Help and support"], ["menuitem", "Your account"], ["menuitem", "Settings"], ["menuitem", "Amazing! mode"]] },
      { name: "Spending", opener: ["menu", "false"], items: [["menuitem", "See spending"]] },
      { name: "Help and support", opener: ["menu", "false"], items: HELP.map((words) => ["menuitem", words]) }
    ]);
  });

  it("moves with the arrows over its own rows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    const { drawn } = await opened(1280);
    expect(keysIn(drawn, 3)).toEqual(menuKeys(3));
  });

  it("moves with the arrows in Help and support's menu beside it", async () => {
    const { drawn } = await opened(1280);
    expect(keysIn(drawn, 4, 2)).toEqual(menuKeys(4));
  });
});

describe("a menu beside the account menu, from the keyboard", () => {
  /** `key` pressed on Help and support's row at `width`: whether its menu opened, where the focus went, the key taken. */
  function pressedOnHelp(width, key) {
    display.width.value = width;
    const page = { activeElement: null, querySelector: (selector) => (selector === "[aria-labelledby=\"help-row\"] [role=\"menuitem\"]" ? first : null) };
    const first = { focus() { page.activeElement = this; }, name: "Help centre" };
    vi.stubGlobal("document", page);
    const menu = bareMount(MercbotAccountMenu, { displayName: "Anna Rossi", initials: "AR" });
    const event = { key, currentTarget: { id: "help-row" }, taken: false, preventDefault() { this.taken = true; } };
    menu.setup.enterBeside("help", event);
    const seen = [menu.setup.beside.help, page.activeElement?.name ?? null, event.taken];
    menu.unmount();
    return seen;
  }

  it("on a computer, the right arrow, Enter and Space open it and put the focus on its first item", () => {
    expect(["ArrowRight", "Enter", " "].map((key) => pressedOnHelp(1280, key))).toEqual([
      [true, "Help centre", true], [true, "Help centre", true], [true, "Help centre", true]
    ]);
  });

  it("on a computer, leaves the other keys to the menu around it", () => {
    expect(["ArrowDown", "ArrowLeft", "Escape"].map((key) => pressedOnHelp(1280, key))).toEqual([[false, null, false], [false, null, false], [false, null, false]]);
  });

  it("on a phone, leaves the keys to the row, which opens its items under it", () => {
    expect(pressedOnHelp(390, "ArrowRight")).toEqual([false, null, false]);
  });
});

describe("the account menu on a phone", () => {
  it("says Spending's figure in an item that can't be chosen, and holds its box, a group named Spending of See spending", async () => {
    const { html } = await opened(390);
    expect(menusIn(html)[0].items.slice(0, 2)).toEqual([["menuitem", "Spending", "aria-disabled=true"], ["menuitem", "See spending"]]);
    expect(elements(html, /class="mb-spending[ "]/u).map((box) => [box.role, box["aria-label"]])).toEqual([["group", "Spending"]]);
  });

  it("opens Help and support's items under its row as a group named by the row, each a menu item", async () => {
    // Drawn as the menu draws it, its row tapped open.
    const app = createSSRApp({
      render: () => h(MercbotInlineSubmenu, null, {
        activator: ({ props }) => h("div", { ...props, role: "menuitem" }, "Help and support"),
        default: () => HELP.map((words) => h("div", { role: "menuitem" }, words))
      })
    });
    app.mixin({ serverPrefetch() { if (this.$.type === MercbotInlineSubmenu) this.$.setupState.open = true; } });
    const html = await renderToString(app);
    const group = elements(html, /role="group"/u)[0];
    expect([wordsIn(html, new RegExp(`id="${group["aria-labelledby"]}"`, "u")), wordsIn(html, /role="menuitem"/u)]).toEqual([["Help and support"], ["Help and support", ...HELP]]);
  });
});
