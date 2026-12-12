import { describe, expect, it, vi } from "vitest";

// A chat's computer full screen (D-197): a take-over the server can't find the chat's computer for says it's gone; and
// closing the live view hands the computer back only when the person had control of it themselves, never while
// teaching (Stop finishes a lesson) or when a hand-over card opened it (its I'm done or Can't do it settles it, D-14).
// The routes are stand-ins recording each hand-back.
const api = vi.hoisted(() => ({ handBacks: [], takeOver: async () => ({ messages: [] }) }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({
  computerApi: {
    takeOver: (chatId) => api.takeOver(chatId),
    handBack: async (chatId) => (api.handBacks.push(chatId), { messages: [] })
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
const { useLiveView } = await import("../../src/components/mercbot/useLiveView.js");

/** The live view as the chat panel makes it, Chef leading chat 9, with what it reports said into `said`. */
function liveView(said = []) {
  api.handBacks = [];
  api.takeOver = async () => ({ messages: [] });
  return useLiveView({
    store: { appendMessages: () => {}, updateChat: () => {} },
    work: { setWork: () => {}, requestReply: async () => {} },
    chatBotFace: () => ({ id: "8", name: "Shopper" }),
    chatLeader: () => ({ id: "7", name: "Chef" }),
    reportFailure: (text) => said.push(text)
  });
}

describe("a take-over of a chat's computer that isn't there", () => {
  it("says the chat's computer isn't there any more, and leaves the view closed", async () => {
    const said = [];
    const live = liveView(said);
    api.takeOver = async () => { throw Object.assign(new Error("Not found."), { status: 404 }); };
    expect(await live.takeOver({ chatId: "9" })).toBe(false);
    expect([said, live.liveView.value]).toEqual([["This chat's computer isn't there any more."], null]);
  });
});

describe("closing the live view", () => {
  it("hands the computer back when the person had taken it over", async () => {
    const live = liveView();
    await live.takeOver({ chatId: "9" });
    await live.closeLive();
    expect([api.handBacks, live.liveView.value]).toEqual([["9"], null]);
  });

  it("hands nothing back while teaching a lesson", async () => {
    const live = liveView();
    live.teach({ botId: "8", chatId: "9" });
    await live.closeLive();
    expect([api.handBacks, live.liveView.value]).toEqual([[], null]);
  });

  it("hands nothing back when a hand-over card opened it", async () => {
    const live = liveView();
    await live.takeOverFor({ message: { id: "m5" }, chatId: "9" });
    await live.closeLive();
    expect([api.handBacks, live.liveView.value]).toEqual([[], null]);
  });
});
