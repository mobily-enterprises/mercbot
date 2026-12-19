import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";

// A chat's bots asked for their reply, refused (a 4xx): the chat's error line says the server's own sentence (a limit
// reached, a bot archived), with Try again, or Mercbot's words for a refusal with none of its own. A reply that failed
// on the way (a proxy's 5xx, or no answer) isn't refused: it's asked for again (chatReplyRestarts.vitest.js). The reply route
// is a stand-in: `refusal` is what it throws.
const route = vi.hoisted(() => ({ refusal: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { reply: async () => { throw route.refusal; } } }));
const { useChatWork } = await import("../../src/components/mercbot/useChatWork.js");

async function errorLine(refusal) {
  route.refusal = refusal;
  const appended = [];
  const store = {
    messagesByChat: ref({ 9: [] }),
    appendMessages: (chatId, messages) => appended.push(...messages),
    updateChat: () => {},
    knowsChat: () => true,
    chatsNow: () => []
  };
  const work = useChatWork({ store });
  await work.requestReply("9");
  return appended.filter((message) => message.kind === "error").map((message) => message.body.text);
}

describe("a reply that doesn't come", () => {
  it("says the server's refusal in the chat", async () => {
    expect(await errorLine(Object.assign(new Error("This home has used today's AI allowance. It starts again at midnight UTC."), { status: 429, code: "bots_daily_limit" })))
      .toEqual(["This home has used today's AI allowance. It starts again at midnight UTC."]);
  });

  it("says it couldn't get a reply when the request was refused without words of its own", async () => {
    expect(await errorLine(Object.assign(new Error("Request failed with status 404."), { status: 404 }))).toEqual(["Couldn't get a reply. Something went wrong on Mercbot's side. Try again."]);
  });
});
