import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A long reply finishes on the server in the background: the page waits for the chat's news and asks again every 30
// seconds. The reply route is a stand-in that says the reply is still going until the test says it's done; the clock
// is the test's.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()), createHttpClient: () => ({ request: async () => ({}) }) }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: { reply: vi.fn() }
}));

const DONE = { chat: { id: "7" }, messages: [{ id: "101", kind: "text", role: "bot", body: { text: "Booked." } }] };

function chatWork() {
  const store = {
    messagesByChat: ref({ 7: [{ id: "100", kind: "text", role: "user", body: { text: "Book it." } }] }),
    updateChat: () => {},
    appendMessages: () => {},
    replaceMessage: () => {}
  };
  return useChatWork({ store });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("waiting for a long reply's news", () => {
  it("takes a wait that timed out off the chat's queue", async () => {
    vi.useFakeTimers();
    const removed = [];
    const mapDelete = Map.prototype.delete;
    vi.spyOn(Map.prototype, "delete").mockImplementation(function (key) {
      if (this.get(key) instanceof Set) removed.push(key);
      return mapDelete.call(this, key);
    });
    chatsApi.reply.mockResolvedValueOnce({ pending: true }).mockResolvedValueOnce({ pending: true }).mockResolvedValue(DONE);
    const done = chatWork().requestReply("7");
    await vi.advanceTimersByTimeAsync(30000);
    expect(removed, "the first wait, timed out").toEqual(["7"]);
    await vi.advanceTimersByTimeAsync(31000);
    await done;
    expect(removed, "the second wait, timed out").toEqual(["7", "7"]);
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
