import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat with its bot (D-147) closed while it was still opening, or while the bot was still writing: nothing of it
// keeps going. Its news follows only an open chat, and a reply's polling stops with it. The chat routes answer when the
// test says; the clock is the test's.
const calls = vi.hoisted(() => ({ botChat: [], follows: 0, stops: 0, replies: 0 }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({
  ...(await importOriginal()),
  followChatNews: () => {
    calls.follows += 1;
    return () => {
      calls.stops += 1;
    };
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: {
    get: async (id) => ({ chat: { id } }),
    messages: async () => ({ messages: [{ id: "1", kind: "text", role: "user", body: { text: "Hi" } }], cursor: "c1", more: false }),
    markRead: async () => {},
    send: async () => ({ messages: [{ id: "2", kind: "text", role: "user", body: { text: "Why?" } }] }),
    reply: async () => {
      calls.replies += 1;
      return { pending: true, messages: [] };
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { botChat: () => new Promise((resolve) => calls.botChat.push(() => resolve({ chat: { id: "9" } }))) }
}));

const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const props = { slug: "study", bot: { name: "Coach" }, snapshot: () => null };
const settle = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => vi.useRealTimers());

describe("an app's chat closed early", () => {
  it("follows no news once it's closed while still opening", async () => {
    vi.useFakeTimers();
    Object.assign(calls, { follows: 0, stops: 0 });
    calls.botChat.length = 0;
    const chat = bareMount(AppBotChat, props);
    chat.unmount();
    calls.botChat[0]();
    await settle();
    expect(calls.follows - calls.stops).toBe(0);
  });

  it("stops asking for the bot's reply once it's closed", async () => {
    vi.useFakeTimers();
    Object.assign(calls, { replies: 0 });
    calls.botChat.length = 0;
    const chat = bareMount(AppBotChat, props);
    calls.botChat[0]();
    await settle();
    chat.setup.send({ text: "Why?" });
    await settle();
    await vi.advanceTimersByTimeAsync(3000);
    const asked = calls.replies;
    expect(asked).toBe(3);
    chat.unmount();
    await vi.advanceTimersByTimeAsync(60000);
    expect(calls.replies).toBe(asked);
  });
});
