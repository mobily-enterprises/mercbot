import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// A draft card in an app's chat (D-147): its Send and Discard reach the server as they do in the shell's chats
// (useChatActions.js settleDraft). The card shows what the server answered; one that didn't go through is ready to press
// again and the chat says why; a Send the bot carries out gets its reply after the card. The chats' API is a stand-in,
// and so is the chat view, which keeps what the chat hands it: the draft card's press reaches the chat through it.
const calls = vi.hoisted(() => ({ settles: [], replies: [], settleFails: null, panel: null }));
vi.mock("@/components/mercbot/MercbotChatPanel.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      name: "MercbotChatPanel",
      inheritAttrs: false,
      setup(_props, { attrs }) {
        calls.panel = attrs;
        return () => null;
      }
    })
  };
});
vi.mock("@/components/mercbot/MercbotAvatar.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotAvatar", setup: () => () => null }) };
});
vi.mock("@/components/mercbot/chatsApi.js", () => ({
  sleep: async () => {},
  chatsApi: {
    messages: async () => ({ messages: [], more: false }),
    markRead: async () => {},
    settleDraft: async (chatId, messageId, answer) => {
      calls.settles.push([chatId, messageId, answer]);
      if (calls.settleFails) throw calls.settleFails;
      return { messages: [{ ...DRAFT, body: { ...DRAFT.body, status: answer.action === "send" ? "send" : "discarded" } }] };
    },
    reply: async (chatId, afterMessageId, options) => {
      calls.replies.push([chatId, afterMessageId, options]);
      return { messages: [] };
    }
  }
}));
const DRAFT = { id: "5", kind: "draft", role: "bot", body: { status: "pending", to: "sam@example.com", text: "See you at 6." } };
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

/**
 * The app's chat open with its draft card, then `answer` pressed on the card as it reaches the chat (its Send or
 * Discard). Answers the chat's own state after, and how often the card was readied to press again.
 */
async function pressed(answer, { settleFails = null } = {}) {
  Object.assign(calls, { settles: [], replies: [], settleFails, panel: null });
  const props = { slug: "inbox", bot: { name: "Postie" }, snapshot: () => ({}) };
  const { setup } = await rendered(AppBotChat, props, (chat) => {
    chat.problem = "";
    chat.chat = { id: "36" };
    chat.messages = [DRAFT];
  });
  let readied = 0;
  await calls.panel.onSettleDraft?.({ message: DRAFT, answer, onFail: () => { readied += 1; } });
  return { chat: setup, readied };
}

describe("a draft card in an app's chat", () => {
  it("is discarded on the server when its Discard is pressed, and shows as discarded", async () => {
    const { chat, readied } = await pressed({ action: "discard" });
    expect([calls.settles, chat.messages.map((message) => message.body.status), readied])
      .toEqual([[["36", "5", { action: "discard" }]], ["discarded"], 0]);
  });

  it("is ready to press again when its Discard didn't go through, and the chat says why", async () => {
    const settleFails = Object.assign(new Error("That draft has already been dealt with."), { status: 409 });
    const { chat, readied } = await pressed({ action: "discard" }, { settleFails });
    expect([chat.messages.map((message) => message.body.status), readied, chat.sendProblem])
      .toEqual([["pending"], 1, "That draft has already been dealt with."]);
  });

  it("gets the bot's reply after the card once its Send is the bot's to carry out", async () => {
    await pressed({ action: "send", text: "See you at 6.", to: "sam@example.com", cc: "" });
    expect(calls.replies).toEqual([["36", "5", { afterCard: true }]]);
  });
});
