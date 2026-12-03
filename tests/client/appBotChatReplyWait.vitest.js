import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat (D-147) waiting for its bot's reply asks for it again as the chat's news comes (its messages changed,
// on the home's event stream), or after 30 s without any; not every 1.5 s (Speed pass, A-1): a minute of a bot still
// writing, with no news, is 3 asks, not 41. The chat routes are stand-ins whose reply stays pending until the test
// says; the news is the test's; the clock is the test's.
const world = vi.hoisted(() => ({ replies: 0, pending: true, onNews: null }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({
  ...(await importOriginal()),
  followChatNews: (onNews) => {
    world.onNews = onNews;
    return () => { world.onNews = null; };
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    get: async (id) => ({ chat: { id } }),
    messages: async () => ({ messages: [{ id: "1", kind: "text", role: "user", body: { text: "Hi" } }], cursor: "c1", more: false }),
    markRead: async () => {},
    send: async () => ({ messages: [{ id: "2", kind: "text", role: "user", body: { text: "Why?" } }] }),
    reply: async () => {
      world.replies += 1;
      return world.pending ? { pending: true, messages: [] } : { pending: false, messages: [{ id: "3", kind: "text", role: "bot", body: { text: "Because." } }] };
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "9" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const settle = () => vi.advanceTimersByTimeAsync(0);

afterEach(() => {
  vi.useRealTimers();
  Object.assign(world, { replies: 0, pending: true, onNews: null });
});

async function waitingForReply() {
  vi.useFakeTimers();
  const chat = bareMount(AppBotChat, { slug: "study", bot: { name: "Coach" }, snapshot: () => null });
  await settle();
  chat.setup.send({ text: "Why?" });
  await settle();
  return chat;
}

describe("an app's chat waiting for its bot's reply", () => {
  it("asks 3 times in a minute with no news: at once, then every 30 s", async () => {
    const chat = await waitingForReply();
    await vi.advanceTimersByTimeAsync(29999);
    expect(world.replies).toBe(1);
    await vi.advanceTimersByTimeAsync(30001);
    expect(world.replies).toBe(3);
    chat.unmount();
    await settle();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("asks again as the chat's news comes, and shows the reply then; another chat's news asks nothing", async () => {
    const chat = await waitingForReply();
    world.onNews("12");
    await settle();
    expect(world.replies).toBe(1);
    world.pending = false;
    world.onNews("9");
    await settle();
    expect([world.replies, chat.setup.messages.map((message) => message.id), chat.setup.status]).toEqual([2, ["1", "2", "3"], ""]);
    chat.unmount();
  });
});
