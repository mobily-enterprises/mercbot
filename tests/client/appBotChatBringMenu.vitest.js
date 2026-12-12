import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { elements } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";

// An app's chat's + (AppBotChat.vue), Bring another bot into this chat, as a screen reader and the keyboard meet it
// (docs/ui-style.md, "Menus"): its opener says it opens a menu, the menu is named by it, each bot a menu item; while the
// home's bots load, or when none is left to bring in, the one row saying so is a menu item that can't be chosen
// (aria-disabled, reached by the arrows but not by Tab); and the keys are a menu's. The chat routes are stand-ins;
// Vuetify's menu is drawn in place, open.
const world = vi.hoisted(() => ({ bots: [] }));
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({ ...(await importOriginal()), followChatNews: () => () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    get: async (id) => ({ chat: { id, bots: world.bots } }),
    messages: async () => ({ messages: [], cursor: null, more: false }),
    markRead: async () => {}
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (_error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "30" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

const PANTRY = { botId: "7", name: "Pantry" };

/** The app's chat with Pantry in it and the home's bots `homeBots` (null: still loading): its HTML and what it drew. */
function open(homeBots) {
  world.bots = [PANTRY];
  return renderedWithPresses(AppBotChat, { slug: "shopping-list", bot: { id: "7", name: "Pantry" }, snapshot: () => null }, { drive: async (setup) => {
    await nextTurn();
    setup.homeBots = homeBots;
  } });
}
const HOME_BOTS = [{ id: "7", name: "Pantry" }, { id: "1", name: "Mercbot" }, { id: "3", name: "Ledger" }];

describe("an app's chat's Bring another bot into this chat", () => {
  it("opens a menu named by it, each bot not in the chat a menu item, by name", async () => {
    expect(menusIn((await open(HOME_BOTS)).html)).toEqual([{
      name: "Bring another bot into this chat",
      opener: ["menu", "false"],
      items: [["menuitem", "Ledger"], ["menuitem", "Mercbot"]]
    }]);
  });

  it("says the home's bots are loading in a menu item that can't be chosen, out of Tab's way", async () => {
    const { html } = await open(null);
    expect([menusIn(html)[0].items, elements(html, /role="menuitem"/u).map((item) => item.tabindex)])
      .toEqual([[["menuitem", "Loading the home's bots…", "aria-disabled=true"]], ["-1"]]);
  });

  it("says there are no other bots to bring in, in a menu item that can't be chosen, out of Tab's way", async () => {
    const { html } = await open(HOME_BOTS.slice(0, 1));
    expect([menusIn(html)[0].items, elements(html, /role="menuitem"/u).map((item) => item.tabindex)])
      .toEqual([[["menuitem", "No other bots to bring in", "aria-disabled=true"]], ["-1"]]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await open(HOME_BOTS)).drawn, 2)).toEqual(menuKeys(2));
  });
});
