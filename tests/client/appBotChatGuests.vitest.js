import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { guestChoices, guestsOf, headLine } from "../../src/components/apps/appBotChat.js";

// Other bots in an app's chat (the owner, 9 Dec): shown beside the app's bot in the panel's header, each taken out by its
// ×, another brought in by the +, and the header's line saying who else is there. The chat routes answer as the test
// says; the server's limit of 2 is tested with the routes (inviteBotCard.integration.test.js).
const calls = vi.hoisted(() => ({ removed: [], added: [], gets: 0, chat: null, refuse: null }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({ ...(await importOriginal()), followChatNews: () => () => {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { list: async () => ({ bots: [{ id: "7", name: "Pantry" }, { id: "1", name: "Mercbot" }, { id: "3", name: "Ledger" }, { id: "4", name: "Old", archivedAt: "2026-01-01" }] }) }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: async () => {},
  chatsApi: {
    get: async () => {
      calls.gets += 1;
      return { chat: calls.chat };
    },
    messages: async () => ({ messages: [], cursor: null, more: false }),
    markRead: async () => {},
    removeBot: async (chatId, botId) => {
      if (calls.refuse) throw new Error(calls.refuse);
      calls.removed.push([chatId, botId]);
      calls.chat = { ...calls.chat, bots: calls.chat.bots.filter((bot) => bot.botId !== botId) };
      return { chat: calls.chat };
    },
    addMembers: async (chatId, picks) => {
      if (calls.refuse) throw new Error(calls.refuse);
      calls.added.push([chatId, picks]);
      calls.chat = { ...calls.chat, bots: [...calls.chat.bots, ...picks.bots.map((botId) => ({ botId, name: botId === "3" ? "Ledger" : "?" }))] };
      return {};
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { botChat: async () => ({ chat: { id: "30" } }) }
}));

const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const PANTRY = { botId: "7", name: "Pantry" };
const MERCBOT = { botId: "1", name: "Mercbot" };

async function opened(bots) {
  Object.assign(calls, { removed: [], added: [], gets: 0, refuse: null, chat: { id: "30", bots } });
  const panel = bareMount(AppBotChat, { slug: "shopping-list", bot: { id: "7", name: "Pantry" }, snapshot: () => null });
  await nextTurn();
  return panel;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("other bots in an app's chat", () => {
  it("are the chat's bots besides the app's own", () => {
    expect(guestsOf({ bots: [PANTRY, MERCBOT] }, "7")).toEqual([MERCBOT]);
    expect(guestsOf({ bots: [PANTRY] }, "7")).toEqual([]);
  });

  it("can be any of the home's active bots not in the chat, offered by name on the +", () => {
    const home = [{ id: "7", name: "Pantry" }, { id: "1", name: "Mercbot" }, { id: "3", name: "Ledger" }, { id: "2", name: "Atlas" }, { id: "4", name: "Old", archivedAt: "x" }];
    expect(guestChoices({ bots: [PANTRY, MERCBOT] }, home).map((bot) => bot.name)).toEqual(["Atlas", "Ledger"]);
  });

  it("are named in the chat's head line", () => {
    expect(headLine([])).toBe("Sees what's on your screen as you write. Only you see this chat.");
    expect(headLine([MERCBOT])).toBe("Sees what's on your screen as you write. Mercbot is in this chat too.");
    expect(headLine([MERCBOT, { name: "Ledger" }])).toBe("Sees what's on your screen as you write. Mercbot and Ledger are in this chat too.");
  });

  it("show beside the app's bot, and its × takes one out of the chat, which the header then follows", async () => {
    const panel = await opened([PANTRY, MERCBOT]);
    expect(panel.setup.guests).toEqual([MERCBOT]);
    await panel.setup.takeOut(MERCBOT);
    expect(calls.removed).toEqual([["30", "1"]]);
    expect(panel.setup.guests).toEqual([]);
    panel.unmount();
  });

  it("going out, stay for their backflips' time, greyed, unless motion is reduced", async () => {
    const panel = await opened([PANTRY, MERCBOT]);
    vi.useFakeTimers();
    vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
    const leaving = panel.setup.takeOut(MERCBOT);
    await vi.advanceTimersByTimeAsync(800);
    expect(panel.setup.changing).toBe("1");
    expect(panel.setup.guests).toEqual([MERCBOT]);
    await vi.advanceTimersByTimeAsync(100);
    await leaving;
    expect(panel.setup.guests).toEqual([]);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    panel.unmount();
  });

  it("going out with motion reduced, go as soon as the chat lets them, greyed meanwhile, with no flips to wait for", async () => {
    const panel = await opened([PANTRY, MERCBOT]);
    vi.useFakeTimers();
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    const leaving = panel.setup.takeOut(MERCBOT);
    const greyed = panel.setup.changing;
    await vi.advanceTimersByTimeAsync(0);
    const gone = [panel.setup.guests, panel.setup.changing];
    await vi.advanceTimersByTimeAsync(900);
    await leaving;
    expect([greyed, ...gone]).toEqual(["1", [], ""]);
    vi.unstubAllGlobals();
    vi.useRealTimers();
    panel.unmount();
  });

  it("are brought in by the +, from the home's bots it loads, and a refusal is said in the panel with nothing changed", async () => {
    const panel = await opened([PANTRY, MERCBOT]);
    await panel.setup.loadChoices();
    expect(panel.setup.choices.map((bot) => bot.name)).toEqual(["Ledger"]);
    await panel.setup.bringIn({ id: "3", name: "Ledger" });
    expect(calls.added).toEqual([["30", { bots: ["3"] }]]);
    expect(panel.setup.guests.map((bot) => bot.name)).toEqual(["Mercbot", "Ledger"]);

    calls.refuse = "This app's chat already has 2 other bots besides its own: take one out before bringing in another.";
    await panel.setup.bringIn({ id: "9", name: "Otto" });
    expect(panel.setup.memberProblem).toBe(calls.refuse);
    expect(panel.setup.guests.map((bot) => bot.name)).toEqual(["Mercbot", "Ledger"]);
    panel.unmount();
  });
});
