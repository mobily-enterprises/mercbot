import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// An app's chat (AppBotChat.vue, D-147) waiting for its bot's reply asks again every 30 s with no news, for 15 minutes
// at most: a reply still pending then is asked for no more, and the working line goes (the reply shows in the chat when
// it next opens). The chat routes are stand-ins whose reply is always pending; the clock is the test's.
const world = vi.hoisted(() => ({ replies: 0 }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({ ...(await importOriginal()), followChatNews: () => () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    get: async (id) => ({ chat: { id } }),
    messages: async () => ({ messages: [{ id: "1", kind: "text", role: "user", body: { text: "Hi" } }], cursor: "c1", more: false }),
    markRead: async () => {},
    send: async () => ({ messages: [{ id: "2", kind: "text", role: "user", body: { text: "Why?" } }] }),
    reply: async () => {
      world.replies += 1;
      return { pending: true, messages: [] };
    }
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (_error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "9" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");
const settle = () => vi.advanceTimersByTimeAsync(0);
const MINUTE = 60 * 1000;

afterEach(() => {
  vi.useRealTimers();
  world.replies = 0;
});

async function waitingForReply() {
  vi.useFakeTimers();
  const chat = bareMount(AppBotChat, { slug: "study", bot: { id: "7", name: "Coach" }, snapshot: () => null });
  await settle();
  chat.setup.send({ text: "Why?" });
  await settle();
  return chat;
}

describe("an app's chat whose reply is still pending after 15 minutes", () => {
  it("has asked 31 times by then: at once, then every 30 s", async () => {
    const chat = await waitingForReply();
    await vi.advanceTimersByTimeAsync(15 * MINUTE - 1);
    const before = world.replies;
    await vi.advanceTimersByTimeAsync(1);
    expect([before, world.replies]).toEqual([30, 31]);
    chat.unmount();
  });

  it("asks no more after them", async () => {
    const chat = await waitingForReply();
    await vi.advanceTimersByTimeAsync(15 * MINUTE);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(world.replies).toBe(31);
    chat.unmount();
  });

  it("takes its working line away", async () => {
    const chat = await waitingForReply();
    await vi.advanceTimersByTimeAsync(MINUTE);
    const working = chat.setup.status;
    await vi.advanceTimersByTimeAsync(14 * MINUTE);
    expect([working, chat.setup.status, chat.setup.replying]).toEqual(["Thinking it over", "", []]);
    chat.unmount();
  });
});
