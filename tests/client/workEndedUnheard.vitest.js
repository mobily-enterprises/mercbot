import { describe, expect, it } from "vitest";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// Work whose end the page didn't hear (its stream was down) and found ended by a reconnect's catch-up, the server's
// whole word on who works where (plan item 17: what a reconnect catches up on calls without ringing), told apart from
// work heard ending live. The store is a stand-in that knows no chat.

const STORE = { knowsChat: () => false };
const room = (id, bots = []) => ({ id, bots });
const builder = { botId: "b1", working: { status: "Building", at: "2026-12-22T10:00:00Z", forUserId: "1" } };

describe("work whose end the page didn't hear", () => {
  it("is found ended by a reconnect's catch-up", () => {
    const work = useChatWork({ store: STORE });
    work.botWorking("2", "b1", true, "1", "Building");
    work.chatFromServer([room("2")], { whole: true, sentAt: 1 });
    expect([work.speakersByChat.value["2"] || [], work.endedUnheard("2")]).toEqual([[], true]);
  });

  it("is not work heard ending, nor work the catch-up finds still going", () => {
    const work = useChatWork({ store: STORE });
    work.botWorking("2", "b1", true, "1", "Building");
    work.chatFromServer([room("2")], { whole: true, sentAt: 1 });
    work.botWorking("2", "b1", true, "1", "Building");
    work.botWorking("2", "b1", false);
    work.botWorking("3", "b1", true, "1", "Building");
    work.chatFromServer([room("3", [builder])], { whole: true, sentAt: 1 });
    expect([work.endedUnheard("2"), work.endedUnheard("3")]).toEqual([false, false]);
  });
});
