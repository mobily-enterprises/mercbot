import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A draft's Needs approval (docs/ui-style.md, "Menus") as a screen reader and the keyboard meet it: it says it opens a
// menu, named by it, whose first row is the setting, a checkbox menu item checked and not changeable here, and whose
// second is the menu item Manage rules; the keys are a menu's. Vuetify's menu is drawn in place, open.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const { default: MercbotDraftCard } = await import("../../src/components/mercbot/MercbotDraftCard.vue");

const MAIL = { id: "41", kind: "draft", body: { status: "pending", from: "anna@example.com", subject: "Tiles", to: "ben@example.com", cc: "", via: "Gmail", text: "See you at six." } };
const card = () => renderedWithPresses(MercbotDraftCard, { message: MAIL });

describe("a draft's Needs approval", () => {
  it("opens a menu named Needs approval: the setting a checked checkbox item that can't be changed here, then Manage rules", async () => {
    expect(menusIn((await card()).html)).toEqual([{
      name: "Needs approval",
      opener: ["menu", "false"],
      items: [["menuitemcheckbox", "Needs approval", "true", "aria-disabled=true"], ["menuitem", "Manage rules"]]
    }]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await card()).drawn, 2)).toEqual(menuKeys(2));
  });
});
