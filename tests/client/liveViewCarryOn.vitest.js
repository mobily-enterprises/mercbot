import { beforeEach, describe, expect, it, vi } from "vitest";

// After a hand-over card (D-14): "I'm done" hands the computer back and asks the chat's bot to carry on after the card;
// "Can't do it" hands it back and asks nothing (the server's own line tells the bot). A lesson's Stop (D16) says the bot
// is putting it together while the recording saves, and takes that away when the save is refused. The routes are
// stand-ins; the chat's work (useChatWork) is a double recording each call.
const SAVED = async () => ({ messages: [] });
const routes = vi.hoisted(() => ({ teachStop: null }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({ computerApi: { handBack: async () => ({ messages: [] }) } }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    settleHandover: async () => ({ messages: [] }),
    teachStop: (chatId, botId) => routes.teachStop(chatId, botId)
  }
}));
const { useLiveView } = await import("../../src/components/mercbot/useLiveView.js");
// Each test starts with the recording saved; one whose save is refused says so itself.
beforeEach(() => {
  routes.teachStop = SAVED;
});

/** The live view with the chat's work recorded in `work.calls`, what it reports said into `said`. */
function liveView() {
  const work = { calls: { setWork: [], requestReply: [] } };
  const said = [];
  const live = useLiveView({
    store: { appendMessages: () => {}, updateChat: () => {} },
    work: {
      setWork: (...args) => work.calls.setWork.push(args),
      requestReply: async (...args) => work.calls.requestReply.push(args)
    },
    chatBotFace: () => null,
    chatLeader: () => null,
    reportFailure: (text) => said.push(text)
  });
  return { live, work: work.calls, said };
}

describe("a hand-over card settled", () => {
  it("asks the bot to carry on after the card when the person is done", async () => {
    const { live, work } = liveView();
    await live.settleHandover({ message: { id: "m5" }, outcome: "done", chatId: "9" });
    expect(work.requestReply).toEqual([["9", { afterCard: true }]]);
  });

  it("asks the bot for nothing when the person can't do it", async () => {
    const { live, work } = liveView();
    await live.settleHandover({ message: { id: "m5" }, outcome: "cant", chatId: "9" });
    expect(work.requestReply).toEqual([]);
  });
});

describe("a lesson's Stop", () => {
  it("says the bot is putting it together, and clears it when the save is refused", async () => {
    routes.teachStop = async () => { throw Object.assign(new Error("down"), { status: 503 }); };
    const { live, work, said } = liveView();
    live.teach({ botId: "8", chatId: "9" });
    await live.finishTeaching();
    expect([work.setWork, said]).toEqual([[["9", "Putting it together"], ["9", ""]], ["The recording didn't save. Try teaching it again. Something went wrong on Mercbot's side. Try again."]]);
  });
});
