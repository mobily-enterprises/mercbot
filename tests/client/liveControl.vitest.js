import { beforeEach, describe, expect, it, vi } from "vitest";

// A chat's computer (D-197) has one person in control at a time (D16): when the server says someone else took over the
// computer this person has open in control, the live view goes back to watching; their own take-over, or another chat's
// news, leaves it as it is.
const api = vi.hoisted(() => ({ takeOver: async () => ({ messages: [], control: { userId: "2" } }), handBack: async () => ({ messages: [] }) }));
vi.mock("../../src/components/mercbot/computerApi.js", () => ({ computerApi: api }));
// The chats API's stand-in, whose calls a test sets for itself: emptied before each test, so none inherits another's.
const chatsApiDouble = vi.hoisted(() => ({}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: chatsApiDouble }));
beforeEach(() => {
  for (const name of Object.keys(chatsApiDouble)) delete chatsApiDouble[name];
});
const { useLiveView } = await import("../../src/components/mercbot/useLiveView.js");

/** The live view as the chat panel makes it, Chef leading chat 9 and any failure thrown; `parts` replaces any of it. */
const liveView = (parts = {}) => useLiveView({
  store: { appendMessages: () => {}, updateChat: () => {} },
  work: { setWork: () => {}, requestReply: async () => {} },
  chatBotFace: () => ({ name: "Chef" }),
  chatLeader: () => ({ id: "7", name: "Chef" }),
  reportFailure: (text, error) => { throw error || new Error(text); },
  ...parts
});
/** A live view whose failures are said into `said`, with nothing to set working. */
const liveSaying = (said) => liveView({ store: { appendMessages: () => {} }, work: {}, reportFailure: (text) => said.push(text) });

async function inControl() {
  const live = liveView();
  await live.takeOver({ chatId: "9" });
  return live;
}

describe("a take-over the server refuses", () => {
  // Someone else having it never refuses (computerControl.js takes it from them); a computer that didn't start does.
  it("says what the server said, and stays watching", async () => {
    const said = [];
    const live = liveSaying(said);
    const takeOver = api.takeOver;
    api.takeOver = async () => {
      throw Object.assign(new Error("This chat's computer couldn't start. Try again in a minute."), { status: 409, code: "computer_not_started" });
    };
    try {
      expect(await live.takeOver({ chatId: "9" })).toBe(false);
    } finally {
      api.takeOver = takeOver;
    }
    expect([said, live.liveView.value]).toEqual([["This chat's computer couldn't start. Try again in a minute."], null]);
  });
});

describe("a refusal of the chat's computer", () => {
  // The server says why it refused (an archived chat, a busy computer): the person reads its words, not "Try again".
  const archived = () => Object.assign(new Error("This chat is archived. Unarchive it to continue."), { status: 409, code: "bots_chat_archived" });

  it("says what the server said for a take-over and a hand-back", async () => {
    const said = [];
    const live = liveSaying(said);
    const { takeOver, handBack } = api;
    api.takeOver = async () => { throw archived(); };
    api.handBack = async () => { throw Object.assign(new Error("This chat's computer is busy with another hand-back. Try again in a moment."), { status: 503, code: "computer_hand_back_busy" }); };
    try {
      await live.takeOver({ chatId: "9" });
      await live.handBack({ chatId: "9" });
    } finally {
      Object.assign(api, { takeOver, handBack });
    }
    expect(said).toEqual(["This chat is archived. Unarchive it to continue.", "This chat's computer is busy with another hand-back. Try again in a moment."]);
  });

  it("keeps its own words when the server gave none", async () => {
    const said = [];
    const live = liveSaying(said);
    const { takeOver, handBack } = api;
    api.takeOver = async () => { throw Object.assign(new Error("Failed to fetch"), { status: 0 }); };
    api.handBack = async () => { throw Object.assign(new Error("Internal server error."), { status: 500 }); };
    try {
      await live.takeOver({ chatId: "9" });
      await live.handBack({ chatId: "9" });
    } finally {
      Object.assign(api, { takeOver, handBack });
    }
    expect(said).toEqual(["You couldn't take over just now. Couldn't reach Mercbot. Check your connection and try again.", "That didn't hand back. Something went wrong on Mercbot's side. Try again."]);
  });

  it("says what the server said for a hand-over card it refuses", async () => {
    const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
    chatsApi.settleHandover = async () => {
      throw Object.assign(new Error("That's already been dealt with."), { status: 409, code: "bots_card_closed" });
    };
    const said = [];
    await liveSaying(said).settleHandover({ message: { id: "m5" }, outcome: "done", chatId: "9" });
    expect(said).toEqual(["That's already been dealt with."]);
  });

  it("says what the server said for a lesson whose finish it refuses", async () => {
    const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
    const refusal = "Only the person recording this demonstration can finish it. You can hand the computer back instead.";
    chatsApi.teachStop = async () => {
      throw Object.assign(new Error(refusal), { status: 403, code: "bots_teach_not_yours" });
    };
    const said = [];
    const live = liveView({ store: { appendMessages: () => {} }, work: { setWork: () => {} }, reportFailure: (text) => said.push(text) });
    live.teach({ botId: "8", chatId: "9" });
    await live.finishTeaching();
    expect(said).toEqual([refusal]);
  });
});

describe("someone else taking over an open computer", () => {
  it("puts this person's live view back to watching, and says so", async () => {
    const live = await inControl();
    expect(live.computerChanged({ chatId: "9", control: "5" }, "2")).toBe(true);
    expect(live.liveView.value.inControl).toBe(false);
  });

  it("leaves it alone for their own take-over and for another chat's computer", async () => {
    const live = await inControl();
    expect(live.computerChanged({ chatId: "9", control: "2" }, "2")).toBe(false);
    expect(live.computerChanged({ chatId: "10", control: "5" }, "2")).toBe(false);
    expect(live.liveView.value.inControl).toBe(true);
  });
});

// One computer is open at a time, and it can be minimised while the person chats (D-185).
describe("a chat's computer minimised, and one open at a time", () => {
  it("minimises and comes back full size as it was", async () => {
    const live = await inControl();
    live.minimise();
    expect(live.liveView.value).toMatchObject({ chatId: "9", inControl: true, minimised: true });
    live.restore();
    expect(live.liveView.value).toMatchObject({ inControl: true, minimised: false });
  });

  it("opening the computer already open, minimised, brings it back instead of starting again", async () => {
    const live = await inControl();
    live.minimise();
    live.openComputer({ chatId: "9" });
    expect(live.liveView.value).toMatchObject({ chatId: "9", inControl: true, minimised: false });
  });

  it("opening another chat's puts the open one away, handing it back when the person had control", async () => {
    const handedBack = [];
    const handBack = api.handBack;
    api.handBack = async (target) => {
      handedBack.push(target);
      return { messages: [] };
    };
    try {
      const live = await inControl();
      live.minimise();
      live.openComputer({ chatId: "10" });
      await Promise.resolve();
      expect([live.liveView.value, handedBack]).toEqual([
        { botId: null, chatId: "10", inControl: false, handover: null, teach: false, minimised: false },
        ["9"]
      ]);
      // Only watching, the one put away has nothing to hand back.
      live.openComputer({ chatId: "11" });
      await Promise.resolve();
      expect(handedBack).toHaveLength(1);
    } finally {
      api.handBack = handBack;
    }
  });
});

describe("the bot a live view speaks of", () => {
  const live = () => liveView({
    store: { appendMessages: () => {} },
    work: {},
    chatBotFace: (chatId, botId) => ({ id: botId, name: botId === "8" ? "Shopper" : "Chef" }),
    chatLeader: (chatId) => (chatId === "9" ? { id: "7", name: "Chef" } : null),
    reportFailure: () => {}
  });

  it("is the chat's leader, which uses its computer, or none in a chat without one", () => {
    const view = live();
    view.openComputer({ chatId: "9" });
    expect(view.liveBot.value).toEqual({ id: "7", name: "Chef" });
    view.openComputer({ chatId: "10" });
    expect(view.liveBot.value).toBeNull();
  });

  it("is the bot being taught while teaching", () => {
    const view = live();
    view.teach({ botId: "8", chatId: "9" });
    expect(view.liveBot.value).toEqual({ id: "8", name: "Shopper" });
  });
});

// A hand-over card is settled in its own chat (D-14), whatever computer is open: a card in chat 10 settled while chat
// 9's computer is open (minimised, say) goes to chat 10 and leaves chat 9's view as it is; "I'm done" on the live view
// itself settles its own chat's card and closes it.
describe("settling a hand-over card", () => {
  async function settling() {
    const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
    const settled = [];
    chatsApi.settleHandover = async (chatId, messageId, outcome) => {
      settled.push([chatId, messageId, outcome]);
      return { messages: [] };
    };
    const handedBack = [];
    const handBack = api.handBack;
    api.handBack = async (chatId) => { handedBack.push(chatId); return { messages: [] }; };
    const live = liveView();
    return { live, settled, handedBack, restore: () => { api.handBack = handBack; } };
  }

  it("settles a card in its own chat while another chat's computer is open, which stays open", async () => {
    const { live, settled, handedBack, restore } = await settling();
    try {
      live.openComputer({ chatId: "9" });
      await live.settleHandover({ message: { id: "m5" }, outcome: "cant", chatId: "10" });
      expect([settled, handedBack, live.liveView.value?.chatId]).toEqual([[["10", "m5", "cant"]], ["10"], "9"]);
    } finally {
      restore();
    }
  });

  it("settles the live view's own card from its I'm done, and closes it", async () => {
    const { live, settled, restore } = await settling();
    try {
      live.openComputer({ chatId: "9" });
      await live.settleHandover({ message: { id: "m6" }, outcome: "cant" });
      expect([settled, live.liveView.value]).toEqual([[["9", "m6", "cant"]], null]);
    } finally {
      restore();
    }
  });
});

describe("stopping a lesson", () => {
  it("saves the recording once when Stop is pressed twice, the second press after the view closed", async () => {
    const { chatsApi } = await import("../../src/components/mercbot/chatsApi.js");
    const stops = [];
    chatsApi.teachStop = async (chatId, botId) => { stops.push([chatId, botId]); return { messages: [] }; };
    const live = liveView({ store: { appendMessages: () => {} }, work: { setWork: () => {} }, chatLeader: () => null });
    live.teach({ botId: "8", chatId: "9" });
    await Promise.all([live.finishTeaching(), live.finishTeaching()]);
    expect(stops).toEqual([["9", "8"]]);
  });
});

// Watch small (the owner, 7 Dec 2026; D-185 amended): a chat's computer opens straight to the small live picture beside
// the chats, to watch while chatting; Watch brings the same one back full size. It's for watching: never in control.
describe("Watch small", () => {
  it("opens the chat's computer straight to the small live picture, watching, and Watch brings it back full size", () => {
    const live = liveView();
    live.openComputer({ chatId: "9", small: true });
    const small = { ...live.liveView.value };
    live.openComputer({ chatId: "9" });
    expect([small.chatId, small.minimised, small.inControl, live.liveView.value.minimised]).toEqual(["9", true, false, false]);
  });
});
