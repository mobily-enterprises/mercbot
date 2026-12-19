import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";

// What the person does in the open chat, refused or failed on the way: a refusal says the server's own sentence (a limit,
// a missing right, a card already answered), and a failure on the way says what didn't happen in Mercbot's words, never
// the browser's ("Failed to fetch") or a hidden server failure's. A card's answer is sent once however often it's pressed.
// The chat routes are stand-ins that answer as the real client does: a refusal has its status, code and sentence.
const api = vi.hoisted(() => ({
  send: vi.fn(), react: vi.fn(), answer: vi.fn(), settleDraft: vi.fn(), settleSecureForm: vi.fn(), discuss: vi.fn(), voiceCall: vi.fn(),
  cancelRequest: vi.fn()
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: api }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { cancelRequest: api.cancelRequest } }));
const { useChatActions } = await import("../../src/components/mercbot/useChatActions.js");

const refused = (status, code, message) => Object.assign(new Error(message), { status, code });
const offline = () => Object.assign(new Error("Failed to fetch"), { status: 0 });
const broken = () => Object.assign(new Error("Internal server error."), { status: 500 });
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen", people: [{ userId: "1", name: "Anna Rossi" }], bots: [CHEF] };

function actions() {
  const failures = [];
  const made = useChatActions({
    currentChat: ref(KITCHEN),
    store: { messagesByChat: ref({}), updateChat: () => {}, appendMessages: () => {}, replaceMessage: () => {}, removeMessage: () => {} },
    work: { playMood: () => {}, requestReply: async () => {} },
    reportFailure: (text) => failures.push(text),
    notify: () => {},
    openAddBots: () => {},
    me: () => "1"
  });
  return { made, failures };
}

beforeEach(() => {
  setCurrentHome("rossi");
  for (const route of Object.values(api)) route.mockReset();
});

describe("a refusal in the open chat says the server's own sentence", () => {
  it("for a message the server refused", async () => {
    const { made, failures } = actions();
    api.send.mockRejectedValueOnce(refused(429, "bots_rate_limited", "You've sent a lot in a short time. Wait a minute, then send again."));
    await made.send({ text: "Hello", quotes: [], attachments: [], replyTo: null });
    expect(failures).toEqual(["You've sent a lot in a short time. Wait a minute, then send again."]);
  });

  it("for a reaction the server refused", async () => {
    const { made, failures } = actions();
    api.react.mockRejectedValueOnce(refused(404, "bots_message_not_found", "That message isn't in this chat any more."));
    await made.react({ message: { id: "5", body: { reactions: {} } }, emoji: "👍" });
    expect(failures).toEqual(["That message isn't in this chat any more."]);
  });

  it("for a card's answer the server refused", async () => {
    const { made, failures } = actions();
    api.answer.mockRejectedValueOnce(refused(409, "bots_card_answered", "That card has been answered already."));
    await made.answerChoice({ message: { id: "5" }, selected: ["A"] });
    expect(failures).toEqual(["That card has been answered already."]);
  });

  it("for a request between bots the server wouldn't cancel", async () => {
    const { made, failures } = actions();
    api.cancelRequest.mockRejectedValueOnce(refused(403, "bots_request_not_yours", "Only the person who asked can cancel this request."));
    await made.cancelRequest("3");
    expect(failures).toEqual(["Only the person who asked can cancel this request."]);
  });

  it("for a voice conversation's record the server refused", async () => {
    const { made, failures } = actions();
    api.voiceCall.mockRejectedValueOnce(refused(403, "bots_not_in_chat", "You're not in this chat any more."));
    await made.endVoiceConversation({ chatId: "9", botId: "7", seconds: 30 });
    expect(failures).toEqual(["You're not in this chat any more."]);
  });
});

describe("a failure on the way says what didn't happen, in Mercbot's words", () => {
  it("for a draft's Send or Discard", async () => {
    const { made, failures } = actions();
    api.settleDraft.mockRejectedValueOnce(offline());
    await made.settleDraft({ message: { id: "5" }, answer: { action: "send" } });
    expect(failures).toEqual(["That didn't go through. Couldn't reach Mercbot. Check your connection and try again."]);
  });

  it("for a secure form's answer", async () => {
    const { made, failures } = actions();
    api.settleSecureForm.mockRejectedValueOnce(broken());
    await made.answerSecureForm({ message: { id: "5" }, answer: { action: "close" } });
    expect(failures).toEqual(["That didn't go through. Something went wrong on Mercbot's side. Try again."]);
  });

  it("for a discussion that didn't start", async () => {
    const { made, failures } = actions();
    api.discuss.mockRejectedValueOnce(offline());
    await made.discuss({ question: "Which oven?", onDone: () => {} });
    expect(failures).toEqual(["That discussion didn't start. Couldn't reach Mercbot. Check your connection and try again."]);
  });

  it("while a refusal of those still says the server's sentence", async () => {
    const { made, failures } = actions();
    api.settleDraft.mockRejectedValueOnce(refused(409, "bots_draft_settled", "That draft was sent already."));
    await made.settleDraft({ message: { id: "5" }, answer: { action: "send" } });
    expect(failures).toEqual(["That draft was sent already."]);
  });
});

describe("a card's answer", () => {
  it("is sent once when it's pressed again before the first answer is back", async () => {
    const { made, failures } = actions();
    let answer;
    api.answer.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const first = made.answerChoice({ message: { id: "5" }, selected: ["A"] });
    const second = made.answerChoice({ message: { id: "5" }, selected: ["A"] });
    answer({ messages: [] });
    await Promise.all([first, second]);
    expect(api.answer).toHaveBeenCalledTimes(1);
    expect(failures).toEqual([]);
  });
});

describe("a request between bots' Cancel", () => {
  it("is sent once when it's pressed again before the first is back", async () => {
    const { made, failures } = actions();
    let done;
    api.cancelRequest.mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    const first = made.cancelRequest("3");
    const second = made.cancelRequest("3");
    done({});
    await Promise.all([first, second]);
    expect([api.cancelRequest.mock.calls, failures]).toEqual([[["3"]], []]);
  });

  it("tells the card when it failed, so it can be pressed again", async () => {
    const { made } = actions();
    api.cancelRequest.mockRejectedValueOnce(offline());
    const failed = [];
    await made.cancelRequest("3", () => failed.push("3"));
    expect(failed).toEqual(["3"]);
    api.cancelRequest.mockResolvedValueOnce({});
    await made.cancelRequest("3");
    expect(api.cancelRequest).toHaveBeenCalledTimes(2);
  });
});
