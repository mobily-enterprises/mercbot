import { computed, ref } from "vue";
import { describe, expect, it, vi } from "vitest";

// Discuss (D-115) from the composer: once the discussion's card is there, the question has left the composer of the
// chat it was asked in, whichever chat the person has moved to meanwhile; another chat's unsent text stays. This is
// useChatActions' half, the shell's saved drafts; the panel's own composer is chatDiscussSwitch.vitest.js's.
const api = vi.hoisted(() => ({ asked: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { discuss: (chatId, question) => new Promise((resolve) => api.asked.push({ chatId, question, answer: resolve })) }
}));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: {} }));
const { useChatActions } = await import("../../src/components/mercbot/useChatActions.js");

describe("Discuss started in one chat", () => {
  it("clears that chat's question once its card is there, after the person moved to another chat, and keeps the other's text", async () => {
    const open = ref({ id: "9", people: [], bots: [] });
    const drafts = ref({ 9: "Which oven?", 12: "Plant tomatoes" });
    const appended = [];
    const { discuss } = useChatActions({
      currentChat: computed(() => open.value),
      store: { messagesByChat: ref({}), updateChat: () => {}, appendMessages: (chatId, messages) => appended.push([chatId, messages]) },
      work: {},
      drafts,
      reportFailure: () => {},
      notify: () => {},
      openAddBots: () => {},
      me: () => "1"
    });
    const done = vi.fn();
    const started = discuss({ question: "Which oven?", onDone: done });
    open.value = { id: "12", people: [], bots: [] };
    api.asked[0].answer({ messages: [{ id: "500", kind: "discussion" }] });
    await started;
    expect(appended).toEqual([["9", [{ id: "500", kind: "discussion" }]]]);
    expect(drafts.value).toEqual({ 12: "Plant tomatoes" });
    expect(done).toHaveBeenCalledTimes(1);
  });
});
