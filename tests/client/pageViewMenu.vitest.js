import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// An open page's More (docs/ui-style.md, "Menus") as a screen reader and the keyboard meet it: More says it opens a
// menu, named by it, of Versions (an HTML page's only) and Download a copy, each a menu item; the keys are a menu's.
// Vuetify's menu is drawn in place, open; the page's own parts are nothing.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotPageFrame.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageShare.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageVersions.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotMarkdownPage.vue", () => none);
const { default: MercbotPageView } = await import("../../src/components/mercbot/MercbotPageView.vue");

const page = (path) => renderedWithPresses(MercbotPageView, { botId: "7", chatId: "3", path, title: "Plan" });

describe("an open page's More", () => {
  it("opens a menu named More of Versions and Download a copy, each a menu item, for an HTML page", async () => {
    expect(menusIn((await page("/files/chat/plan.html")).html)).toEqual([
      { name: "More", opener: ["menu", "false"], items: [["menuitem", "Versions"], ["menuitem", "Download a copy"]] }
    ]);
  });

  it("opens a menu named More of Download a copy alone, a menu item, for a Markdown page", async () => {
    expect(menusIn((await page("/files/chat/plan.md")).html)).toEqual([
      { name: "More", opener: ["menu", "false"], items: [["menuitem", "Download a copy"]] }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await page("/files/chat/plan.html")).drawn, 2)).toEqual(menuKeys(2));
  });
});
