import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatActions } from "../../src/components/mercbot/useChatActions.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";
import { nextTurn } from "./settle.js";

// How a chat's bots answer what's written (R3, D-112), as the page has it: in a chat of one person every bot answers,
// so the page shows them working at once; with several people only the bots called answer, and maybe none, so the page
// shows a bot working only once the server says one started; a reply with nothing in it shows nothing; a chat of people
// only asks for no reply; and the reply after a card's answer says so. The bot's reaction comes with the sent message:
// the page asks for nothing more (D-155). The chat routes are stand-ins that record each call.
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()), createHttpClient: () => ({ request: async () => ({}) }) }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  chatsApi: { reply: vi.fn(), activity: vi.fn(), send: vi.fn(), answer: vi.fn() }
}));

const KIM = { userId: "1", name: "Kim Lee" };
const ADA = { userId: "2", name: "Ada Byron" };
const member = (botId, name, extra = {}) => ({ chatBotId: `m${botId}`, botId, name, color: "#1E86FC", shape: "cloud", archived: false, waitingTask: null, ...extra });
const OTTO = member("b1", "Otto");
const VERA = member("b2", "Vera");

/** Chat 7, with Kim and Ada and Otto unless told otherwise. */
const chatOf = (extra = {}) => ({ id: "7", kind: "public", title: "Kitchen", everyone: false, directBotId: null, onboardingStep: null, people: [KIM, ADA], bots: [OTTO], ...extra });

beforeEach(() => vi.clearAllMocks());

/** The page's work for chat 7, its store a stand-in that records what it was given. */
function pageWith() {
  const appended = [];
  const updated = [];
  const store = {
    messagesByChat: ref({ 7: [{ id: "100", kind: "text", role: "user", authorUserId: "1", authorBotId: null, body: { text: "Yes, see you at seven." } }] }),
    updateChat: (chat) => updated.push(chat),
    knowsChat: () => true,
    appendMessages: (_chatId, messages) => appended.push(...messages),
    replaceMessage: () => {}
  };
  return { appended, updated, work: useChatWork({ store }) };
}

describe("a reply in a chat where only the bots called answer", () => {
  it("left to the people shows nothing: no mood, no working line, no message", async () => {
    vi.useFakeTimers();
    try {
      const { work, appended, updated } = pageWith();
      chatsApi.reply.mockResolvedValue({ chat: { id: "7", lastActivityAt: "now" }, messages: [] });
      const done = work.requestReply("7", { untilStarted: true });
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(chatsApi.reply).toHaveBeenCalledWith("7", "100", { afterCard: false });
      expect([work.moodByChat.value[7], work.workByChat.value[7]]).toEqual([undefined, undefined]);
      expect(appended).toEqual([]);
      expect(updated).toEqual([{ id: "7", lastActivityAt: "now" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the bot working once the server says one started there, then its answer", async () => {
    vi.useFakeTimers();
    try {
      const { work, appended } = pageWith();
      let answer;
      chatsApi.reply.mockReturnValue(new Promise((resolve) => (answer = resolve)));
      const done = work.requestReply("7", { untilStarted: true });
      await vi.advanceTimersByTimeAsync(1000);
      expect([work.moodByChat.value[7], work.workByChat.value[7]], "nothing yet").toEqual([undefined, undefined]);
      work.workStarted("7");
      expect(work.moodByChat.value[7]).toBe("attention");
      await vi.advanceTimersByTimeAsync(300);
      expect(work.workByChat.value[7]).toBe("Thinking it over");
      answer({ chat: { id: "7" }, messages: [{ id: "101", kind: "text", role: "bot", authorUserId: null, authorBotId: "b1", body: { text: "The shop opens at 10." } }] });
      await vi.advanceTimersByTimeAsync(1000);
      await done;
      expect(appended.map((message) => message.id)).toEqual(["101"]);
      expect(work.workByChat.value[7]).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("in a chat of one person shows it working at once", async () => {
    vi.useFakeTimers();
    try {
      const { work } = pageWith();
      chatsApi.reply.mockReturnValue(new Promise(() => {}));
      work.requestReply("7");
      expect(work.moodByChat.value[7]).toBe("attention");
      await vi.advanceTimersByTimeAsync(300);
      expect(work.workByChat.value[7]).toBe("Thinking it over");
    } finally {
      vi.useRealTimers();
    }
  });
});

/** The open chat's actions, its work a stand-in that records what it was asked. */
function actionsFor(chat) {
  const asked = [];
  const work = {
    playMood: () => {},
    requestReply: async (chatId, options) => asked.push([chatId, options])
  };
  const store = {
    messagesByChat: ref({}),
    updateChat: () => {},
    knowsChat: () => true,
    appendMessages: () => {},
    replaceMessage: () => {},
    removeMessage: () => {}
  };
  const actions = useChatActions({
    currentChat: ref(chat), store, work,
    reportFailure: () => {}, notify: () => {}, openAddBots: () => {}, me: () => "1"
  });
  return { actions, asked };
}

const sent = { messages: [{ id: "101", kind: "text", role: "user", authorUserId: "1", authorBotId: null, body: { text: "Hi" } }] };

describe("sending", () => {
  it("with several people in the chat, asks for the reply until a bot starts", async () => {
    chatsApi.send.mockResolvedValue(sent);
    const { actions, asked } = actionsFor(chatOf());
    await actions.send({ text: "Hi" });
    expect(chatsApi.send.mock.calls[0][0]).toBe("7");
    expect(asked.map(([chatId, options]) => [chatId, options.untilStarted])).toEqual([["7", true]]);
  });

  it("with one person, asks every bot at once", async () => {
    chatsApi.send.mockResolvedValue(sent);
    const alone = actionsFor(chatOf({ people: [KIM] }));
    await alone.actions.send({ text: "Hi" });
    expect(alone.asked).toEqual([["7", undefined]]);
    const twoBots = actionsFor(chatOf({ people: [KIM], bots: [OTTO, VERA] }));
    await twoBots.actions.send({ text: "Hi" });
    expect(twoBots.asked).toEqual([["7", undefined]]);
  });

  it("in a chat of people only, with no bot or only archived ones, asks for no reply", async () => {
    chatsApi.send.mockResolvedValue(sent);
    for (const bots of [[], [member("b3", "Pip", { archived: true })]]) {
      const people = actionsFor(chatOf({ bots }));
      await people.actions.send({ text: "Hi" });
      expect(people.asked, "no bot to answer").toEqual([]);
    }
  });

  // D-155, amended 7 Dec 2026: the bot's reaction is picked on the server as the message is kept, with no AI call, and
  // comes back with it; the page asks for nothing more.
  it("makes no call for the bot's reaction: it comes with the sent message, and shows on it", async () => {
    const reacted = { messages: [{ ...sent.messages[0], body: { text: "Otto, find the train times", reactions: { "bot:b1": "👀" } } }] };
    chatsApi.send.mockResolvedValue(reacted);
    for (const chat of [chatOf({ people: [KIM] }), chatOf()]) {
      const { work } = pageWith();
      const shown = [];
      const store = { messagesByChat: ref({}), updateChat: () => {}, knowsChat: () => true, appendMessages: (_chatId, messages) => shown.push(...messages), replaceMessage: () => {}, removeMessage: () => {} };
      const actions = useChatActions({
        currentChat: ref(chat), store, work: { ...work, requestReply: async () => {} },
        reportFailure: () => {}, notify: () => {}, openAddBots: () => {}, me: () => "1"
      });
      await actions.send({ text: "Otto, find the train times" });
      await nextTurn();
      expect(chatsApi.activity).not.toHaveBeenCalled();
      expect(shown.map((message) => message.body.reactions)).toEqual([{ "bot:b1": "👀" }]);
    }
  });

  it("a card's answer asks for the reply that always follows it", async () => {
    chatsApi.answer.mockResolvedValue({ messages: [] });
    const { actions, asked } = actionsFor(chatOf());
    await actions.answerChoice({ message: { id: "90" }, selected: ["Yes"] });
    await nextTurn();
    expect([chatsApi.answer.mock.calls, asked]).toEqual([[["7", "90", ["Yes"], null]], [["7", { afterCard: true }]]]);
  });

  it("a GitHub card's answer names the other repository chosen on it (D-128)", async () => {
    chatsApi.answer.mockResolvedValue({ messages: [] });
    const { actions } = actionsFor(chatOf());
    await actions.answerChoice({ message: { id: "92" }, selected: ["Always for this bot"], repository: "ann/notes" });
    expect(chatsApi.answer.mock.calls).toEqual([["7", "92", ["Always for this bot"], "ann/notes"]]);
  });

  it("a card's answer in the welcome chat asks for no reply, as it carries on by itself", async () => {
    chatsApi.answer.mockResolvedValue({ messages: [] });
    const welcome = actionsFor(chatOf({ onboardingStep: "name" }));
    await welcome.actions.answerChoice({ message: { id: "91" }, selected: ["Otto"] });
    await nextTurn();
    expect(welcome.asked).toEqual([]);
  });
});

describe("a card answered just before another chat opens", () => {
  it("still lets the welcome chat it was answered in carry on by itself, asking for no reply there", async () => {
    let answer;
    chatsApi.answer.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const asked = [];
    const currentChat = ref(chatOf({ onboardingStep: "name" }));
    const actions = useChatActions({
      currentChat,
      store: { messagesByChat: ref({}), updateChat: () => {}, knowsChat: () => true, appendMessages: () => {}, replaceMessage: () => {}, removeMessage: () => {} },
      work: { playMood: () => {}, requestReply: async (chatId, options) => asked.push([chatId, options]) },
      reportFailure: () => {}, notify: () => {}, openAddBots: () => {}, me: () => "1"
    });
    const answering = actions.answerChoice({ message: { id: "91" }, selected: ["Otto"] });
    currentChat.value = chatOf({ id: "8", title: "Garden" });
    answer({ messages: [] });
    await answering;
    expect(asked).toEqual([]);
  });
});

describe("a reply after a card's answer that failed", () => {
  it("retried, asks again for the reply to the card (D-204)", async () => {
    vi.useFakeTimers();
    try {
      const { work, appended } = pageWith();
      const removed = [];
      const store = { messagesByChat: ref({}), updateChat: () => {}, knowsChat: () => true, appendMessages: () => {}, replaceMessage: () => {}, removeMessage: (_chatId, id) => removed.push(id) };
      const actions = useChatActions({ currentChat: ref(chatOf({ people: [KIM] })), store, work, reportFailure: () => {}, notify: () => {}, openAddBots: () => {}, me: () => "1" });
      chatsApi.answer.mockResolvedValue({ messages: [] });
      chatsApi.reply.mockRejectedValueOnce({ status: 409 }).mockResolvedValue({ messages: [] });
      await actions.answerChoice({ message: { id: "90" }, selected: ["Yes"] });
      const [failed] = appended;
      expect(failed.kind).toBe("error");
      actions.retry(failed);
      await vi.advanceTimersByTimeAsync(1000);
      expect(removed).toEqual([failed.id]);
      expect(chatsApi.reply.mock.calls.map(([chatId, , options]) => [chatId, options])).toEqual([["7", { afterCard: true }], ["7", { afterCard: true }]]);
    } finally {
      vi.useRealTimers();
    }
  });
});
