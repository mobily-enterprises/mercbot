import { describe, expect, it, vi } from "vitest";
import { wordsIn } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";

// An app's chat (AppBotChat.vue, D-147) that couldn't open says so in its place, in the server's words when it refused,
// with Try again, which opens it. The app's and the chat's routes are stand-ins; the app's chat refuses as the test says.
const world = vi.hoisted(() => ({ refusals: [] }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appBotChat.js", async (importOriginal) => ({ ...(await importOriginal()), followChatNews: () => () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    get: async (id) => ({ chat: { id, bots: [] } }),
    messages: async () => ({ messages: [{ id: "1", kind: "text", role: "bot", body: { text: "Hello." } }], cursor: "c1", more: false }),
    markRead: async () => {}
  }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    botChat: async () => {
      const refusal = world.refusals.shift();
      if (refusal) throw refusal;
      return { chat: { id: "9" } };
    }
  }
}));
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

async function open(refusals) {
  world.refusals = refusals;
  return renderedWithPresses(AppBotChat, { slug: "study", bot: { id: "7", name: "Coach" }, snapshot: () => null }, { drive: () => nextTurn() });
}

describe("an app's chat that couldn't open", () => {
  it("says so in its place, with Try again", async () => {
    expect(wordsIn((await open([new Error("")])).html, /role="alert"/u)).toEqual(["The chat couldn't open. Try again. Try again"]);
  });

  it("says the server's words when it refused", async () => {
    expect(wordsIn((await open([new Error("This app's bot is archived.")])).html, /role="alert"/u)).toEqual(["This app's bot is archived. Try again"]);
  });

  it("Try again opens it, with its messages", async () => {
    const { drawn, setup } = await open([new Error("")]);
    await pressOf(drawn, "VBtn", "Try again")();
    await nextTurn();
    expect([setup.problem, setup.chat.id, setup.messages.map((message) => message.id)]).toEqual(["", "9", ["1"]]);
  });
});
