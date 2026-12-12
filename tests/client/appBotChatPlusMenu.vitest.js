import { describe, expect, it, vi } from "vitest";
import { elements } from "./ssrRendered.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";

// The + in an app's chat's header (AppBotChat.vue) brings another of the home's bots in: its menu says the home's bots
// are loading until they are in, and that there are none to bring in when every one is in the chat already; and with
// GUEST_LIMIT (2) bots in besides the app's own there is no + at all. The chat routes are stand-ins; the menu is drawn
// in place, as it is once open.
const world = vi.hoisted(() => ({ bots: [] }));
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => h("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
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
const MERCBOT = { botId: "1", name: "Mercbot" };
const LEDGER = { botId: "3", name: "Ledger" };

async function open(bots, homeBots) {
  world.bots = bots;
  return renderedWithPresses(AppBotChat, { slug: "shopping-list", bot: { id: "7", name: "Pantry" }, snapshot: () => null }, { drive: async (setup) => {
    await nextTurn();
    setup.homeBots = homeBots;
  } });
}
// A row that can't be chosen says so (aria-disabled), as a menu's row does (docs/ui-style.md, "Menus").
const items = (drawn) => drawn.filter((each) => each.name === "VListItem").map((item) => [item.props.title, item.attrs["aria-disabled"] === "true"]);
const plus = (html) => elements(html, /aria-label="Bring another bot into this chat"/u).length;

describe("the + in an app's chat", () => {
  it("says the home's bots are loading until they are in", async () => {
    expect(items((await open([PANTRY], null)).drawn)).toEqual([["Loading the home's bots…", true]]);
  });

  it("says there are no other bots to bring in when every one is in the chat", async () => {
    expect(items((await open([PANTRY, MERCBOT], [{ id: "7", name: "Pantry" }, { id: "1", name: "Mercbot" }])).drawn)).toEqual([["No other bots to bring in", true]]);
  });

  it("offers the home's bots not in the chat yet", async () => {
    expect(items((await open([PANTRY], [{ id: "7", name: "Pantry" }, { id: "1", name: "Mercbot" }])).drawn)).toEqual([["Mercbot", false]]);
  });

  it("is there with one bot in besides the app's own", async () => {
    expect(plus((await open([PANTRY, MERCBOT], null)).html)).toBe(1);
  });

  it("is gone with two bots in besides the app's own", async () => {
    expect(plus((await open([PANTRY, MERCBOT, LEDGER], null)).html)).toBe(0);
  });
});
