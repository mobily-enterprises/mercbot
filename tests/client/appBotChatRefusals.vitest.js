import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";

// An app's chat (D-147) says a refusal in the server's words, as the shell's chats do (useChatActions.js send,
// useChatWork.js reply): a message the server wouldn't take (the chat archived meanwhile, a limit) says why beside
// "Not sent", and a reply it wouldn't give (AI switched off, the bot archived) says why in the chat's error line. A
// failure that isn't a refusal keeps the chat's own words. The chats' API and the chat view are stand-ins.
const ARCHIVED = "This chat is archived: unarchive it to write here.";
const NO_AI = "Mercbot's AI isn't set up yet: an owner can add its key in Settings.";
const calls = vi.hoisted(() => ({ sendFails: null, replyFails: null }));
vi.mock("@/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    send: async (_chatId, payload) => {
      if (calls.sendFails) throw calls.sendFails;
      return { messages: [{ id: "640", kind: "text", role: "user", body: { text: payload.text } }] };
    },
    reply: async () => {
      if (calls.replyFails) throw calls.replyFails;
      return { messages: [] };
    },
    messages: async () => ({ messages: [], more: false }),
    markRead: async () => {}
  }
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

/** Runs `act` on the chat's own state and functions, with its chat open; the chat's words once it has. */
async function inChat(act) {
  const props = { slug: "desk", bot: { name: "Chorus" }, snapshot: () => ({}) };
  const { text } = await rendered(AppBotChat, props, async (chat) => {
    chat.problem = "";
    chat.chat = { id: "36" };
    await act(chat);
  });
  return text;
}

describe("an app's chat refused by the server", () => {
  it("says why a message wasn't taken, in the server's words, and keeps it with Try again", async () => {
    Object.assign(calls, { sendFails: Object.assign(new Error(ARCHIVED), { status: 409 }), replyFails: null });
    let kept = null;
    const text = await inChat(async (chat) => {
      await chat.send({ text: "What goes out today?" });
      kept = chat.messages.map((message) => [message.body.text, message.failed]);
    });
    expect(kept).toEqual([["What goes out today?", true]]);
    expect(text).toContain(ARCHIVED);
  });

  it("says why a reply wasn't given, in the server's words", async () => {
    Object.assign(calls, { sendFails: null, replyFails: Object.assign(new Error(NO_AI), { status: 409, code: "ai_key_missing" }) });
    let line = null;
    await inChat(async (chat) => {
      await chat.send({ text: "What goes out today?" });
      line = chat.messages.find((message) => message.kind === "error")?.body.text;
    });
    expect(line).toBe(NO_AI);
  });

  it("keeps its own words for a send that failed without a refusal", async () => {
    Object.assign(calls, { sendFails: new TypeError("Failed to fetch"), replyFails: null });
    const sent = await inChat((chat) => chat.send({ text: "Hello?" }));
    expect(sent).toContain("Your message didn't send.");
  });

  it("keeps its own words for a reply that failed without a refusal (502)", async () => {
    Object.assign(calls, { sendFails: null, replyFails: Object.assign(new Error("Request failed with status 502."), { status: 502 }) });
    let line = null;
    await inChat(async (chat) => {
      await chat.send({ text: "Hello?" });
      line = chat.messages.find((message) => message.kind === "error")?.body.text;
    });
    expect(line).toBe("Couldn't get a reply. Something went wrong on Mercbot's side. Try again.");
  });
});
