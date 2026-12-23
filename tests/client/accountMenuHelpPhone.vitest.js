import { describe, expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { bareMount } from "./bareMount.js";

// The account menu's Help and support on a phone: a submenu a phone can't hover to open, so it opens in the menu itself,
// under its row, by a tap (or Enter), which leaves the menu open (MercbotInlineSubmenu.vue). On a computer it stays the
// menu that opens beside the row under the pointer (MercbotMenu). The window's width is the test's (Vuetify's display).
const display = vi.hoisted(() => ({ width: null }));
vi.mock("vuetify", async () => {
  const { ref } = await import("vue");
  display.width = ref(1280);
  return { useDisplay: () => ({ width: display.width }) };
});
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  accountApi: { usage: () => new Promise(() => {}) }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));

const { default: MercbotAccountMenu } = await import("../../src/components/mercbot/MercbotAccountMenu.vue");
const { default: MercbotInlineSubmenu } = await import("../../src/components/mercbot/MercbotInlineSubmenu.vue");
const { default: MercbotMenu } = await import("../../src/components/mercbot/MercbotMenu.vue");

/** What holds Help and support's items in the menu at `width`. */
function helpHolderAt(width) {
  display.width.value = width;
  const menu = bareMount(MercbotAccountMenu, { displayName: "Ben Rossi", initials: "BR" });
  const holder = menu.setup.helpMenu;
  menu.unmount();
  return holder;
}

/** The inline submenu drawn with a row and two items, as the menu draws Help and support. */
const drawn = () => renderToString(createSSRApp({
  render: () => h(MercbotInlineSubmenu, null, {
    activator: ({ props }) => h("button", { ...props, class: "row" }, "Help and support"),
    default: () => [h("span", "Help centre"), h("span", "Take the apps tour")]
  })
}));

describe("the account menu's Help and support on a phone", () => {
  it("opens in the menu itself on a phone", () => {
    expect(helpHolderAt(390)).toBe(MercbotInlineSubmenu);
  });

  it("opens beside the menu on a computer", () => {
    expect(helpHolderAt(1280)).toBe(MercbotMenu);
  });

  it("shows its row alone, said to be closed, until it's tapped", async () => {
    expect((await drawn()).replace(/<!--[^>]*-->/gu, "").replace(/ id="mb-inline-[^"]+"/u, "")).toBe("<button aria-expanded=\"false\" class=\"row\">Help and support</button>");
  });

  it("opens and closes its items with each tap of its row, and keeps the menu open", () => {
    const submenu = bareMount(MercbotInlineSubmenu);
    const tap = { stopped: 0, stopPropagation() { this.stopped += 1; } };
    const seen = [submenu.setup.activatorProps["aria-expanded"]];
    submenu.setup.activatorProps.onClick(tap);
    seen.push(submenu.setup.open, submenu.setup.activatorProps["aria-expanded"]);
    submenu.setup.activatorProps.onClick(tap);
    seen.push(submenu.setup.open, tap.stopped);
    expect(seen).toEqual(["false", true, "true", false, 2]);
    submenu.unmount();
  });

  it("closes on the left arrow, back on its row, and leaves the other keys to the menu around it", () => {
    const submenu = bareMount(MercbotInlineSubmenu);
    const row = { focused: 0, focus() { this.focused += 1; } };
    submenu.setup.activatorProps.onClick({ currentTarget: row, stopPropagation() {} });
    const key = (name) => ({ key: name, stopped: false, stopPropagation() { this.stopped = true; } });
    const down = key("ArrowDown");
    const tab = key("Tab");
    const left = key("ArrowLeft");
    submenu.setup.onKeydown(down);
    submenu.setup.onKeydown(tab);
    const stillOpen = submenu.setup.open;
    submenu.setup.onKeydown(left);
    expect([down.stopped, tab.stopped, stillOpen, left.stopped, submenu.setup.open, row.focused]).toEqual([false, false, true, true, false, 1]);
    submenu.unmount();
  });
});
