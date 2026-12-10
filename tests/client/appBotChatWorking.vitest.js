import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat with another bot brought in (D-147): its working line and its header show the bot that is working, as
// the home's "working" events say, not always the app's bot (the owner, 10 Dec: Pantry bounced while Mercbot answered).
// With no event yet, its one bot is the one working. The chat routes and the news are the test's stand-ins.
const world = vi.hoisted(() => ({ onWorking: null, bots: [] }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({
  ...(await importOriginal()),
  followChatNews: (onNews, onWorking) => {
    world.onWorking = onWorking;
    return () => { world.onWorking = null; };
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    get: async (id) => ({ chat: { id, bots: world.bots } }),
    messages: async () => ({ messages: [], cursor: "c1", more: false }),
    markRead: async () => {},
    send: async () => ({ messages: [{ id: "2", kind: "text", role: "user", body: { text: "@Mercbot thanks" } }] }),
    reply: () => new Promise(() => {})
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "9" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const PANTRY = { botId: "1", name: "Pantry", color: "Green", shape: "round" };
const MERCBOT = { botId: "2", name: "Mercbot", color: "Black", shape: "round" };

afterEach(() => Object.assign(world, { onWorking: null, bots: [] }));

async function asking(bots) {
  world.bots = bots;
  const chat = bareMount(AppBotChat, { slug: "shopping", bot: { id: "1", name: "Pantry" }, snapshot: () => null });
  await vi.waitFor(() => expect(world.onWorking).toBeTypeOf("function"));
  chat.setup.send({ text: "@Mercbot thanks" });
  await vi.waitFor(() => expect(chat.setup.status).toBe("Thinking it over"));
  return chat;
}
const names = (faces) => faces.map((face) => face.name);

describe("an app's chat while a bot works", () => {
  it("shows the guest that works, not the app's bot; another chat's events change nothing", async () => {
    const chat = await asking([PANTRY, MERCBOT]);
    expect([names(chat.setup.statusBots), chat.setup.appBotWorking]).toEqual([[], false]);
    world.onWorking({ chatId: "12", botId: "1", working: true });
    world.onWorking({ chatId: "9", botId: "2", working: true });
    expect([names(chat.setup.statusBots), chat.setup.appBotWorking, chat.setup.workers]).toEqual([["Mercbot"], false, ["2"]]);
    world.onWorking({ chatId: "9", botId: "2", working: false });
    expect(chat.setup.workers).toEqual([]);
    chat.unmount();
  });

  it("shows the app's bot working when it is the chat's one bot, before any event", async () => {
    const chat = await asking([PANTRY]);
    expect(chat.setup.appBotWorking).toBe(true);
    chat.unmount();
  });
});
