import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The line over an app's chat box saying what the bot sees (D-147) is read again every moment while the chat is open,
// as the screen changes under it. It names the screen, the record and the typed fields, none of which is in the screen's
// drawn words: each moment read every part and every list row on the screen from the page all the same, 40 times a
// minute. The line is now read without them; a message sent still carries them. The chat routes are stand-ins; the
// clock is the test's.
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({ ...(await importOriginal()), followChatNews: () => () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: async () => {},
  chatsApi: {
    get: async (id) => ({ chat: { id } }),
    messages: async () => ({ messages: [], cursor: "c1", more: false }),
    markRead: async () => {},
    send: async () => ({ messages: [{ id: "2", kind: "text", role: "user", body: { text: "Why?" } }] }),
    reply: async () => ({ messages: [] })
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ errorText: (error, fallback) => fallback, appsApi: { botChat: async () => ({ chat: { id: "9" } }) } }));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

afterEach(() => vi.useRealTimers());

describe("what an app's chat says its bot sees", () => {
  it("is read every moment without reading the screen's drawn words, which only a message sent carries", async () => {
    vi.useFakeTimers();
    const reads = [];
    const snapshot = (options = {}) => {
      reads.push(options.shown === false ? "line" : "screen");
      return { screen: { title: "Lesson" }, record: null, forms: [] };
    };
    const chat = bareMount(AppBotChat, { slug: "study", bot: { name: "Coach" }, snapshot });
    await vi.advanceTimersByTimeAsync(60000);
    expect(reads.filter((read) => read === "screen").length).toBe(0);
    expect(reads.length).toBe(41);
    expect(chat.setup.sees).toBe("Sees: Lesson");
    await chat.setup.send({ text: "Why?" });
    expect(reads.at(-1)).toBe("screen");
    chat.unmount();
  });
});
