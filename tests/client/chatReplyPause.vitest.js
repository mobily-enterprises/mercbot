import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A bot's reply that has come shows its bot concentrating for 600 ms before its messages appear, then happy: the pause
// is chatsApi.js's own sleep, at its real length on the test's clock. The reply route is a stand-in that answers at once.
vi.mock("../../src/components/mercbot/chatsApi.js", async (importOriginal) => ({ ...(await importOriginal()), chatsApi: { reply: vi.fn() } }));

const DONE = { chat: { id: "7" }, messages: [{ id: "101", kind: "text", role: "bot", body: { text: "Booked." } }] };

afterEach(() => vi.useRealTimers());

describe("a bot's reply that has come", () => {
  it("shows the bot concentrating for 600 ms before its messages appear, then happy", async () => {
    vi.useFakeTimers();
    chatsApi.reply.mockResolvedValue(DONE);
    const appended = [];
    const store = {
      messagesByChat: ref({ 7: [{ id: "100", kind: "text", role: "user", body: { text: "Book it." } }] }),
      updateChat: () => {},
      appendMessages: (_chatId, messages) => appended.push(...messages.map((message) => message.body.text))
    };
    const work = useChatWork({ store });
    const done = work.requestReply("7");
    const seen = [];
    for (const ms of [0, 599, 1]) {
      await vi.advanceTimersByTimeAsync(ms);
      seen.push([work.moodByChat.value["7"], [...appended]]);
    }
    await done;
    expect(seen).toEqual([["concentrating", []], ["concentrating", []], ["happy", ["Booked."]]]);
  });
});
