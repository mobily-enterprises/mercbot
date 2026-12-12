import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A long reply finishes on the server in the background: the page waits for the chat's news and asks again every 30
// seconds, and after 20 minutes still going says it couldn't get a reply. The reply route is a stand-in that says the
// reply is still going until the test says it's done; the clock is the test's.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()), createHttpClient: () => ({ request: async () => ({}) }) }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: { reply: vi.fn() }
}));

const DONE = { chat: { id: "7" }, messages: [{ id: "101", kind: "text", role: "bot", body: { text: "Booked." } }] };

/** The page's work for chat 7, with the messages it added. */
function chatWork(appended = []) {
  const store = {
    messagesByChat: ref({ 7: [{ id: "100", kind: "text", role: "user", body: { text: "Book it." } }] }),
    updateChat: () => {},
    appendMessages: (_chatId, messages) => appended.push(...messages),
    replaceMessage: () => {}
  };
  return useChatWork({ store });
}

beforeEach(() => chatsApi.reply.mockReset());
afterEach(() => vi.useRealTimers());

describe("waiting for a long reply's news", () => {
  it("asks again 30 seconds after each answer that it's still going, and at once when the chat's news comes", async () => {
    vi.useFakeTimers();
    chatsApi.reply.mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ pending: true }).mockResolvedValue(DONE);
    const appended = [];
    const work = chatWork(appended);
    const done = work.requestReply("7");
    const asked = [];
    for (const ms of [29999, 1, 5000]) {
      await vi.advanceTimersByTimeAsync(ms);
      asked.push(chatsApi.reply.mock.calls.length);
    }
    work.replyNews("7");
    await vi.advanceTimersByTimeAsync(0);
    asked.push(chatsApi.reply.mock.calls.length);
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect([asked, appended.map((message) => message.body.text)]).toEqual([[1, 2, 2, 3], ["Booked."]]);
  });

  it("says it couldn't get a reply once it has been going 20 minutes, and asks no more", async () => {
    vi.useFakeTimers();
    chatsApi.reply.mockResolvedValue({ pending: true });
    const appended = [];
    const done = chatWork(appended).requestReply("7");
    await vi.advanceTimersByTimeAsync(20 * 60 * 1000 - 1);
    const before = [chatsApi.reply.mock.calls.length, appended.length];
    await vi.advanceTimersByTimeAsync(1);
    await done;
    await vi.advanceTimersByTimeAsync(60000);
    expect([before, chatsApi.reply.mock.calls.length, appended.map((message) => [message.kind, message.body.text])])
      .toEqual([[40, 0], 41, [["error", "Couldn't get a reply."]]]);
  });

  it("leaves no timer behind once the news came", async () => {
    vi.useFakeTimers();
    chatsApi.reply.mockResolvedValueOnce({ pending: true }).mockResolvedValue(DONE);
    const work = chatWork();
    const done = work.requestReply("7");
    await vi.advanceTimersByTimeAsync(1000);
    work.replyNews("7");
    await vi.advanceTimersByTimeAsync(20000);
    await done;
    expect(vi.getTimerCount()).toBe(0);
  });
});
