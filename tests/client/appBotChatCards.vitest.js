import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";

// The cards a bot working in an app's chat (D-147) shows to get the person's help do there what they do in the shell's
// chats: a hand-over card's Take over opens the chat's computer in the person's control and its I'm done hands it back
// and lets the bot carry on (useLiveView.js); a secure form's answer goes to the server, never the bot, and the bot
// carries on (useCardActions.js); a connect card opens the explainer, whose Add account tells the card's chat and signs
// in, coming back to the app's own chat (useConnectApps.js); and a request card's Cancel stops the request. The servers
// are stand-ins, and so is the chat view, which keeps what the chat hands it: each card's press reaches the chat through it.
const calls = vi.hoisted(() => ({ server: [], panel: null, refuse: null }));
const said = (line) => calls.server.push(line);
const refused = (route) => {
  if (calls.refuse?.route === route) throw calls.refuse.error;
};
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
    reply: async (chatId, afterMessageId, options) => {
      said(`reply in ${chatId} after ${afterMessageId}${options?.afterCard ? " to the card" : ""}`);
      return { messages: [] };
    },
    settleHandover: async (chatId, messageId, outcome) => {
      said(`hand-over ${messageId} in ${chatId}: ${outcome}`);
      refused("handover");
      return { messages: [{ ...HANDOVER, body: { ...HANDOVER.body, status: outcome } }] };
    },
    settleSecureForm: async (chatId, messageId, answer) => {
      said(`secure form ${messageId} in ${chatId}: ${answer.action}`);
      refused("secure");
      return { messages: [{ ...FORM, body: { ...FORM.body, status: "submitted" } }] };
    },
    connectFromCard: async (chatId, messageId) => {
      said(`tell chat ${chatId} card ${messageId}`);
      return {};
    }
  }
}));
vi.mock("@/components/mercbot/computerApi.js", () => ({
  computerApi: {
    takeOver: async (chatId) => {
      said(`take over ${chatId}'s computer`);
      refused("take-over");
      return { messages: [] };
    },
    handBack: async (chatId) => {
      said(`hand back ${chatId}'s computer`);
      return { messages: [] };
    }
  }
}));
vi.mock("@/components/mercbot/botsApi.js", () => ({
  botsApi: {
    cancelRequest: async (requestId) => {
      said(`cancel request ${requestId}`);
      refused("cancel");
      return {};
    }
  }
}));
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ push: () => {}, replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@/components/mercbot/signInReturn.js", () => ({ listenForSignIns: () => () => {}, signInInThisTab: () => false }));
vi.mock("@/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    list: async () => ({ plugins: [{ id: "gmail", name: "Gmail", accounts: [] }] }),
    addAccount: async (pluginId, label) => {
      said(`add ${pluginId} "${label}"`);
      return { plugins: [{ id: pluginId, name: "Gmail", accounts: [{ id: "77", name: label }] }], accountId: "77" };
    }
  },
  // Where the sign-in comes back to when it takes the tab: `?chat=` on this page (signInReturn.js rememberWayBack).
  openSignIn: (_path, plugin, account, _router, how = {}) => said(`sign in ${plugin.id} account ${account.id} back to ?chat=${how.cardChat}`)
}));
const HANDOVER = { id: "5", kind: "handover", role: "bot", authorBotId: "7", body: { task: "Solve the puzzle", status: "pending" } };
const FORM = { id: "6", kind: "secure_form", role: "bot", authorBotId: "7", body: { site: "example.com", form: "login", status: "pending" } };
const CONNECT = { id: "8", kind: "connect", role: "bot", authorBotId: "7", body: { app: "Gmail", status: "waiting" } };
const { default: AppBotChat } = await import("../../src/components/apps/AppBotChat.vue");

/** The app's chat (chat 36) open with the bot's cards, and the chat's own state. */
async function openChat() {
  const props = { slug: "inbox", bot: { id: "7", name: "Postie" }, snapshot: () => ({}) };
  const { setup } = await rendered(AppBotChat, props, (chat) => {
    chat.problem = "";
    chat.chat = { id: "36", bots: [{ botId: "7", name: "Postie" }], leaderBotId: "7" };
    chat.messages = [HANDOVER, FORM, CONNECT];
  });
  return setup;
}

beforeEach(() => Object.assign(calls, { server: [], panel: null, refuse: null }));

describe("a hand-over card in an app's chat", () => {
  it("opens the chat's computer in the person's control as its Take over is pressed, with the card's I'm done", async () => {
    const chat = await openChat();
    let done = 0;
    await calls.panel.onTakeOver?.({ message: HANDOVER, done: () => { done += 1; } });
    await nextTurn();
    expect([calls.server, chat.liveView && { chatId: chat.liveView.chatId, inControl: chat.liveView.inControl, handover: chat.liveView.handover?.id }, done])
      .toEqual([["take over 36's computer"], { chatId: "36", inControl: true, handover: "5" }, 1]);
  });

  it("says why when the computer can't be taken over, and opens nothing", async () => {
    calls.refuse = { route: "take-over", error: Object.assign(new Error("This chat is archived. Unarchive it to use its computer."), { status: 409 }) };
    const chat = await openChat();
    await calls.panel.onTakeOver?.({ message: HANDOVER, done: () => {} });
    await nextTurn();
    expect([chat.liveView, chat.sendProblem]).toEqual([null, "This chat is archived. Unarchive it to use its computer."]);
  });

  it("hands the computer back as its I'm done is pressed, and the bot carries on after the card", async () => {
    await openChat();
    await calls.panel.onSettleHandover?.({ message: HANDOVER, outcome: "done", onFail: () => {} });
    expect(calls.server).toEqual(["hand-over 5 in 36: done", "hand back 36's computer", "reply in 36 after 8 to the card"]);
  });
});

describe("a secure form in an app's chat", () => {
  it("sends the person's answer to the server, and the bot carries on after the card", async () => {
    const chat = await openChat();
    await calls.panel.onSecureForm?.({ message: FORM, answer: { action: "submit", username: "sam", password: "secret" } });
    expect([calls.server, chat.messages.find((message) => message.id === "6").body.status])
      .toEqual([["secure form 6 in 36: submit", "reply in 36 after 8 to the card"], "submitted"]);
  });

  it("says why an answer didn't go through, and asks no reply", async () => {
    calls.refuse = { route: "secure", error: Object.assign(new Error("That form has already been dealt with."), { status: 409 }) };
    const chat = await openChat();
    await calls.panel.onSecureForm?.({ message: FORM, answer: { action: "close" } });
    expect([calls.server, chat.sendProblem]).toEqual([["secure form 6 in 36: close"], "That form has already been dealt with."]);
  });
});

describe("a connect card in an app's chat", () => {
  it("opens the explainer, whose Add account tells the card's chat and signs in, coming back to the app's chat", async () => {
    const chat = await openChat();
    await calls.panel.onConnect?.(CONNECT);
    expect([chat.explainerOpen, chat.explainerPlugin?.id]).toEqual([true, "gmail"]);
    await chat.continueConnect({ plugin: chat.explainerPlugin, label: "Work" });
    await nextTurn();
    expect([chat.explainerOpen, calls.server]).toEqual([false, ['add gmail "Work"', "tell chat 36 card 8", "sign in gmail account 77 back to ?chat=1"]]);
  });
});

describe("a request card in an app's chat", () => {
  it("cancels the request as its Cancel is pressed", async () => {
    await openChat();
    let readied = 0;
    await calls.panel.onCancelRequest?.("12", () => { readied += 1; });
    expect([calls.server, readied]).toEqual([["cancel request 12"], 0]);
  });

  it("is ready to press again when the cancel didn't go through, and the chat says why", async () => {
    calls.refuse = { route: "cancel", error: Object.assign(new Error("That request has already finished."), { status: 409 }) };
    const chat = await openChat();
    let readied = 0;
    await calls.panel.onCancelRequest?.("12", () => { readied += 1; });
    expect([readied, chat.sendProblem]).toEqual([1, "That request has already finished."]);
  });
});
