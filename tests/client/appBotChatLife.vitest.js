import { h, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat with its bot (D-147) closed while it was still opening, or while the bot was still writing, or moved to
// another app's chat meanwhile: nothing of it keeps going. Its news follows only an open chat, and a reply's asking
// again (on the chat's news, or after 30 s without any, appBotChatReplyWait.vitest.js) stops with it. The chat routes
// answer when the test says; the clock is the test's.
const calls = vi.hoisted(() => ({ botChat: [], follows: 0, stops: 0, replies: 0, asked: [] }));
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
    reply: async (chatId, afterMessageId) => {
      calls.replies += 1;
      calls.asked.push([chatId, afterMessageId]);
      return { pending: true, messages: [] };
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { botChat: (slug) => new Promise((resolve) => calls.botChat.push(() => resolve({ chat: { id: slug === "study" ? "9" : "10" } }))) }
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
    expect(asked).toBe(1);
    chat.unmount();
    await vi.advanceTimersByTimeAsync(60000);
    expect(calls.replies).toBe(asked);
  });

  it("stops asking for the bot's reply once it moves to another app's chat", async () => {
    vi.useFakeTimers();
    calls.asked = [];
    calls.botChat.length = 0;
    const slug = ref("study");
    const inner = ref(null);
    const frame = bareMount({ setup: () => () => h(AppBotChat, { ...props, slug: slug.value, ref: inner }) });
    calls.botChat[0]();
    await settle();
    inner.value.$.setupState.send({ text: "Why?" });
    await settle();
    slug.value = "budget";
    await settle();
    calls.botChat[1]();
    await settle();
    const moved = calls.asked.length;
    await vi.advanceTimersByTimeAsync(60000);
    expect(calls.asked.slice(moved)).toEqual([]);
    expect(inner.value.$.setupState.messages.filter((message) => message.kind === "error")).toEqual([]);
    frame.unmount();
  });
});
