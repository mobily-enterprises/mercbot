import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// An app's chat (D-147, D-204): a card answered there gets the bot's reply to the card, as the shell's chats ask for it,
// and the suggested questions go once the person has written, so they never sit over the conversation. The chats' API
// and the chat view are stand-ins; the chat's own answer is called as the card's answer calls it.
const calls = vi.hoisted(() => ({ replies: [], failing: 0, answers: [], answerFails: 0, olderFails: 0 }));
vi.mock("@/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    answer: async (chatId, messageId, selected) => {
      calls.answers.push([chatId, messageId, selected]);
      if (calls.answerFails > 0) {
        calls.answerFails -= 1;
        throw Object.assign(new Error("This question was already answered."), { status: 409 });
      }
      return { messages: [{ id: String(messageId), kind: "choice", role: "bot", body: { chosen: selected } }] };
    },
    // The page before message 630: message 629, and none before it; offline once when `olderFails` says so.
    messages: async (chatId, { before } = {}) => {
      if (calls.olderFails > 0) {
        calls.olderFails -= 1;
        throw new TypeError("Failed to fetch");
      }
      return { messages: before ? [{ id: "629", kind: "text", role: "bot", body: { text: "Morning." } }] : [], more: false };
    },
    reply: async (chatId, afterMessageId, options) => {
      calls.replies.push([chatId, afterMessageId, options]);
      if (calls.failing > 0) {
        calls.failing -= 1;
        throw new Error("The reply didn't come.");
      }
      return { messages: [] };
    },
    markRead: async () => {}
  },
  sleep: async () => {}
}));
vi.mock("@/components/mercbot/MercbotChatPanel.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotChatPanel", setup: () => () => null }) };
});
vi.mock("@/components/mercbot/MercbotAvatar.vue", async () => {
  const { defineComponent } = await import("vue");
  return { default: defineComponent({ name: "MercbotAvatar", setup: () => () => null }) };
});
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

/** Runs `act` on the chat's own state and functions, with its chat open. */
async function inChat(act) {
  const app = createSSRApp({ render: () => h(AppBotChat, { slug: "desk", bot: { name: "Chorus" }, suggestions: ["What goes out today?"], snapshot: () => ({}) }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== AppBotChat) return;
      this.$.setupState.chat = { id: "36" };
      await act(this.$.setupState);
    }
  });
  return renderToString(app);
}

describe("an app's chat", () => {
  it("asks for the bot's reply to a card answered there", async () => {
    calls.replies = [];
    await inChat(async (chat) => {
      chat.messages = [{ id: "632", kind: "choice", role: "bot", body: { question: "Which brands?" } }];
      await chat.answer({ message: { id: "632" }, selected: ["Just World of Dark Comedy"] });
    });
    expect(calls.replies).toEqual([["36", "632", { afterCard: true }]]);
  });

  it("asks again for the reply to the card when that reply failed and is retried", async () => {
    calls.replies = [];
    calls.failing = 1;
    await inChat(async (chat) => {
      chat.messages = [{ id: "632", kind: "choice", role: "bot", body: { question: "Which brands?" } }];
      await chat.answer({ message: { id: "632" }, selected: ["Just World of Dark Comedy"] });
      const failed = chat.messages.find((message) => message.kind === "error");
      expect(failed.body.text).toBe("Couldn't get a reply.");
      chat.retry(failed);
    });
    expect(calls.replies).toEqual([["36", "632", { afterCard: true }], ["36", "632", { afterCard: true }]]);
  });

  it("offers its suggested questions only until the person first writes", async () => {
    const seen = [];
    await inChat(async (chat) => {
      seen.push(chat.chips);
      chat.messages = [{ id: "630", kind: "text", role: "user", body: { text: "How does this app work?" } }];
      seen.push(chat.chips);
    });
    expect(seen).toEqual([["What goes out today?"], []]);
  });
});

// A card answered, or the older messages read, that doesn't go through says so where it happened, with Retry, and keeps
// what was there: the card stays open with what was picked, and the messages already shown stay.
describe("an app's chat when a request fails", () => {
  it("says a card's answer didn't go through, in the server's words, with Retry that sends the same answer", async () => {
    calls.replies = [];
    calls.answers = [];
    calls.answerFails = 1;
    let after = null;
    await inChat(async (chat) => {
      const card = { id: "632", kind: "choice", role: "bot", body: { question: "Which brands?" } };
      chat.messages = [card];
      await chat.answer({ message: card, selected: ["Just World of Dark Comedy"] });
      const failed = chat.messages.find((message) => message.kind === "error");
      after = { card: chat.messages[0].body, line: failed?.body.text, replies: calls.replies.length };
      await chat.retry(failed);
      after.retried = chat.messages.map((message) => message.kind);
    });
    expect(after).toEqual({ card: { question: "Which brands?" }, line: "This question was already answered.", replies: 0, retried: ["choice"] });
    expect(calls.answers).toEqual([["36", "632", ["Just World of Dark Comedy"]], ["36", "632", ["Just World of Dark Comedy"]]]);
    expect(calls.replies).toEqual([["36", "632", { afterCard: true }]]);
  });

  it("sends a card's answer once while it's on its way, however often it's pressed", async () => {
    calls.answers = [];
    await inChat(async (chat) => {
      const card = { id: "632", kind: "choice", role: "bot", body: { question: "Which brands?" } };
      chat.messages = [card];
      await Promise.all([chat.answer({ message: card, selected: ["A"] }), chat.answer({ message: card, selected: ["A"] })]);
    });
    expect(calls.answers).toEqual([["36", "632", ["A"]]]);
  });

  it("offers Try again where older messages didn't load, in the words the chats use", async () => {
    calls.olderFails = 1;
    const html = await inChat(async (chat) => {
      chat.messages = [{ id: "630", kind: "text", role: "bot", body: { text: "Hello." } }];
      await chat.loadOlder();
    });
    const alert = /data-testid="app-bot-chat-older-problem"[\s\S]*?<\/button>/u.exec(html)?.[0] ?? "";
    expect(alert.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").replace(/^.*?>/u, "").replaceAll("&#39;", "'").trim()).toBe("Older messages didn't load. Try again");
  });

  it("says older messages didn't load, keeping those shown, and reads them on Try again", async () => {
    calls.olderFails = 1;
    const seen = [];
    await inChat(async (chat) => {
      chat.messages = [{ id: "630", kind: "text", role: "bot", body: { text: "Hello." } }];
      await chat.loadOlder();
      seen.push([chat.olderProblem, chat.messages.map((message) => message.id)]);
      await chat.loadOlder();
      seen.push([chat.olderProblem, chat.messages.map((message) => message.id)]);
    });
    expect(seen).toEqual([["Older messages didn't load.", ["630"]], ["", ["629", "630"]]]);
  });
});
