import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A bot's reply that leaves a card (an ask card, D-281) reaches the page twice: through the chat's news, read at once,
// and as the reply request's answer, which the page shows after a short pause. The person may answer the card in
// between; the reply's answer, made before that, must not put the card back unanswered. The reply route is a stand-in
// the test answers; the clock is the test's.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()), createHttpClient: () => ({ request: async () => ({}) }) }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: { reply: vi.fn(), messages: vi.fn() }
}));

const CARD = { id: "4", kind: "choice", role: "bot", body: { purpose: "ask", question: "Agree to the terms", options: ["Agree"], chosen: null } };
const SAID = { id: "3", kind: "text", role: "bot", body: { text: "Refused: agree to the terms first." } };

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a bot's reply shown after the chat's news brought it", () => {
  it("keeps the card as the person answered it, and adds the reply's messages the page didn't have", async () => {
    vi.useFakeTimers();
    const store = useChatMessages({ chats: ref([]), currentChatId: () => "7" });
    store.appendMessages("7", [{ id: "2", kind: "text", role: "user", body: { text: "Send the form." } }]);
    let answer = null;
    chatsApi.reply.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const replied = useChatWork({ store }).requestReply("7");
    // The news brings the card, and the person answers it, while the reply's answer is on its way.
    store.appendMessages("7", [CARD]);
    store.appendMessages("7", [{ ...CARD, body: { ...CARD.body, chosen: "Agree" } }]);
    answer({ chat: null, messages: [SAID, CARD] });
    await vi.advanceTimersByTimeAsync(1000);
    await replied;
    expect(store.messagesByChat.value["7"].map((message) => [message.id, message.body.chosen ?? message.body.text]))
      .toEqual([["2", "Send the form."], ["4", "Agree"], ["3", "Refused: agree to the terms first."]]);
  });
});
