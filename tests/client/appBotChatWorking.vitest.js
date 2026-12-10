import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat with another bot brought in (D-147): its working line and its header show the bot that is working, as
// the home's "working" events say, not always the app's bot (the owner, 10 Dec: Pantry bounced while Mercbot answered).
// With no event yet, its one bot is the one working. The line stays while any bot works, whichever reply came back first
// (the owner, 10 Dec: Pantry answered a follow-up and Mercbot went invisible for minutes). The chat routes and the news
// are the test's stand-ins; each reply waits until the test answers it.
const world = vi.hoisted(() => ({ onWorking: null, bots: [], replies: [] }));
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
    answer: async () => ({ messages: [{ id: "4", kind: "text", role: "user", body: { text: "Yes" } }] }),
    reply: (chatId, afterMessageId, options) => new Promise((resolve) => world.replies.push({ afterMessageId, ...options, resolve }))
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "9" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const PANTRY = { botId: "1", name: "Pantry", color: "Green", shape: "round" };
const MERCBOT = { botId: "2", name: "Mercbot", color: "Black", shape: "round" };

afterEach(() => Object.assign(world, { onWorking: null, bots: [], replies: [] }));

async function opening(bots) {
  world.bots = bots;
  const chat = bareMount(AppBotChat, { slug: "shopping", bot: { id: "1", name: "Pantry" }, snapshot: () => null });
  await vi.waitFor(() => expect(world.onWorking).toBeTypeOf("function"));
  return chat;
}
async function asking(bots) {
  const chat = await opening(bots);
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

  it("stays while Mercbot works after Pantry answered the follow-up, and goes once Mercbot stops and no reply waits", async () => {
    const chat = await opening([PANTRY, MERCBOT]);
    chat.setup.answer({ message: { id: "3" }, selected: ["yes"] });
    await vi.waitFor(() => expect(world.replies.length).toBe(1));
    world.onWorking({ chatId: "9", botId: "2", working: true, status: "" });
    chat.setup.send({ text: "And the milk?" });
    await vi.waitFor(() => expect(world.replies.length).toBe(2));
    world.replies[1].resolve({ messages: [{ id: "5", kind: "text", role: "bot", authorBotId: "1", body: { text: "Milk added." } }] });
    await vi.waitFor(() => expect(chat.setup.messages.map((message) => message.id)).toContain("5"));
    expect([chat.setup.status, names(chat.setup.statusBots), world.replies[0].afterCard]).toEqual(["Thinking it over", ["Mercbot"], true]);
    world.onWorking({ chatId: "9", botId: "2", working: false });
    world.replies[0].resolve({ messages: [{ id: "6", kind: "text", role: "bot", authorBotId: "2", body: { text: "Done." } }] });
    await vi.waitFor(() => expect(chat.setup.messages.map((message) => message.id)).toContain("6"));
    expect([chat.setup.status, chat.setup.statusBots]).toEqual(["", []]);
    chat.unmount();
  });

  it("says the one working bot's step, as its working event names it", async () => {
    const chat = await opening([PANTRY]);
    world.onWorking({ chatId: "9", botId: "1", working: true, status: "Reading the skill" });
    expect([chat.setup.status, chat.setup.steps, chat.setup.appBotWorking]).toEqual(["Reading the skill", { 1: "Reading the skill" }, true]);
    chat.unmount();
  });

  it("shows a bot working as the chat read says, opened while it works", async () => {
    const chat = await opening([PANTRY, { ...MERCBOT, working: { status: "Searching", at: "2026-12-10T09:00:00.000Z", forUserId: "1" } }]);
    expect([chat.setup.status, names(chat.setup.statusBots), chat.setup.appBotWorking]).toEqual(["Searching", ["Mercbot"], false]);
    chat.unmount();
  });
});
