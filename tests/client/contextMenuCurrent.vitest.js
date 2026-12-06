import { describe, expect, it, vi } from "vitest";
import { rendered, textOf } from "./ssrRendered.js";

// A right-click menu's submenu of choices (a chat's Move to, chatMenus.js) marks the one that holds now with a tick, which
// a screen reader can't see: that row is also the current one (aria-current), the others not. Vuetify's menus are drawn
// in place, open, as a page shows them once opened.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return {
    VMenu: defineComponent({
      name: "VMenu",
      setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()])
    })
  };
});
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

describe("a right-click menu's submenu of choices", () => {
  it("marks the choice that holds now as the current one, and no other", async () => {
    const { html } = await rendered(MercbotContextMenu, { modelValue: true, items: [MOVE_TO] });
    // Each row: its words (its .mb-menu__text) and whether its own element is marked current.
    const rows = html.split(/(?=<div[^>]*class="v-list-item[\s"])/u).slice(1)
      .map((row) => [textOf(/<span class="mb-menu__text">([\s\S]*?)<\/span>/u.exec(row)?.[1] || ""), /aria-current="true"/u.test(/^<div[^>]*>/u.exec(row)[0])])
      .filter(([words]) => ["Work", "Unassigned", "Create section"].includes(words));
    expect(rows).toEqual([["Work", true], ["Unassigned", false], ["Create section", false]]);
  });
});
