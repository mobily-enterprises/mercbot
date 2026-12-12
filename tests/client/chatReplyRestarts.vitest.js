import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A reply asked for whose request failed on the way (the server answering it restarted: a 5xx from the proxy, or no
// answer at all) is still on its way: it's claimed on the server, so the page keeps waiting and asks again, 30 seconds
// later or at once when the chat's news comes, as for a reply still going, and another server takes it over. Only a
// refusal (4xx) ends the wait (chatReplyRefusals.vitest.js). The reply route is a stand-in; the clock is the test's.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: { reply: vi.fn() }
}));

const DONE = { chat: { id: "7" }, messages: [{ id: "101", kind: "text", role: "bot", body: { text: "Booked." } }] };
const BAD_GATEWAY = Object.assign(new Error("Request failed with status 502."), { status: 502 });
const NO_ANSWER = Object.assign(new TypeError("Failed to fetch"), { status: 0 });

/** The page's work for chat 7, with the messages it added. */
function chatWork(appended) {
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

/** A reply whose first request fails with `failure`: the requests made by 29 999 ms and 30 000 ms, and the texts added. */
async function afterFailure(failure) {
  vi.useFakeTimers();
  chatsApi.reply.mockRejectedValueOnce(failure).mockResolvedValue(DONE);
  const appended = [];
  const done = chatWork(appended).requestReply("7");
  const asked = [];
  for (const ms of [29999, 1]) {
    await vi.advanceTimersByTimeAsync(ms);
    asked.push(chatsApi.reply.mock.calls.length);
  }
  await vi.advanceTimersByTimeAsync(1000);
  await done;
  return [asked, appended.map((message) => message.body.text)];
}

describe("a reply whose request failed on the way", () => {
  it("is asked for again 30 seconds after a 5xx, and shows the reply with no error line", async () => {
    expect(await afterFailure(BAD_GATEWAY)).toEqual([[1, 2], ["Booked."]]);
  });

  it("is asked for again 30 seconds after a request that got no answer, and shows the reply with no error line", async () => {
    expect(await afterFailure(NO_ANSWER)).toEqual([[1, 2], ["Booked."]]);
  });

  it("is asked for again at once when the chat's news comes after a 5xx", async () => {
    vi.useFakeTimers();
    chatsApi.reply.mockRejectedValueOnce(BAD_GATEWAY).mockResolvedValue(DONE);
    const appended = [];
    const work = chatWork(appended);
    const done = work.requestReply("7");
    await vi.advanceTimersByTimeAsync(5000);
    work.replyNews("7");
    await vi.advanceTimersByTimeAsync(0);
    const asked = chatsApi.reply.mock.calls.length;
    await vi.advanceTimersByTimeAsync(1000);
    await done;
    expect([asked, appended.map((message) => message.body.text)]).toEqual([2, ["Booked."]]);
  });
});
