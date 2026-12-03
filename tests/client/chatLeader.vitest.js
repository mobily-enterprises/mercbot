import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// The bot that leads a chat (D-197) uses its computer and runs its routines; whoever may invite bots to the chat makes
// another bot in it the leader, from Chat details (MercbotChatDetails' "makeLeader" command). The route is a stand-in
// that records each call and answers the chat as the server would.
const calls = vi.hoisted(() => []);
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, options = {}) {
      calls.push({ url, method: options.method || "GET", body: options.body });
      return { chat: { id: "9", leaderBotId: "8" } };
    }
  })
}));
const { useSidebarCommands } = await import("../../src/components/mercbot/useSidebarCommands.js");

beforeEach(() => {
  calls.length = 0;
  setCurrentHome("rossi");
});

describe("making a bot the chat's leader", () => {
  it("puts the bot to the chat's leader route, and takes the chat it answers into the list", async () => {
    const updated = [];
    const { runCommand } = useSidebarCommands({
      store: { updateChat: (chat) => updated.push(chat) },
      reportFailure: (text, error) => { throw error || new Error(text); }
    });
    await runCommand({ name: "makeLeader", args: { chatId: "9", botId: "8" } });
    expect(calls).toEqual([{ url: "/api/w/rossi/chats/9/leader", method: "PUT", body: { botId: "8" } }]);
    expect(updated).toEqual([{ id: "9", leaderBotId: "8" }]);
  });
});
