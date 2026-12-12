import { describe, expect, it, vi } from "vitest";
import AppBoardCard from "../../src/components/apps/AppBoardCard.vue";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { elements } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";

// A board card's Move (AppBoardCard.vue, D-140) as a screen reader and the keyboard meet it (docs/ui-style.md, "Menus"):
// on a board, a menu named by its button (Move and the card's title), each other column a menu item, the "Move to" over
// them only for the eye (the menu's name says it), and the keys a menu's; on a calendar or timeline, a day to pick, which
// is a small dialog named the same, its button saying it opens one. Vuetify's menu is drawn in place, open.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));

const COLUMNS = [{ value: "To do", label: "To do" }, { value: "Done", label: "Done" }];
const card = (props) => renderedWithPresses(AppBoardCard, { title: "Paint", movable: true, ...props });

describe("a board card's Move", () => {
  it("opens a menu named Move Paint, each other column a menu item", async () => {
    expect(menusIn((await card({ choices: COLUMNS })).html)).toEqual([
      { name: "Move Paint", opener: ["menu", "false"], items: [["menuitem", "To do"], ["menuitem", "Done"]] }
    ]);
  });

  it("shows Move to over the columns only to the eye", async () => {
    expect(elements((await card({ choices: COLUMNS })).html, /class="v-list-subheader[ "]/u).map((each) => each["aria-hidden"])).toEqual(["true"]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await card({ choices: COLUMNS })).drawn, 2)).toEqual(menuKeys(2));
  });
});

describe("a calendar card's Move", () => {
  it("opens a dialog named Move Paint to pick a day in, its button saying so, and no menu", async () => {
    const { html } = await card({ day: "2026-12-12" });
    expect({
      opener: elements(html, /^<button[^>]*aria-label="Move Paint"/u).map((each) => [each["aria-haspopup"], each["aria-expanded"]]),
      dialog: elements(html, /role="dialog"/u).map((each) => each["aria-label"]),
      menus: menusIn(html)
    }).toEqual({ opener: [["dialog", "false"]], dialog: ["Move Paint"], menus: [] });
  });
});
