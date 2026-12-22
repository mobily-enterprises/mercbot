import { beforeEach, describe, expect, it, vi } from "vitest";
import { MERCBOT_CHAT_KEY } from "../../src/components/mercbot/shellChat.js";
import { bareMountChild } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Classic's panel for a chat's computer (plan item 14): it says Off, Starting… (with its step) or On, with Turn on and
// Turn off beside Watch; Watch on a computer that's off asks first, "Turn it on to watch?". Its live view has the same
// labelled Make small and Turn off as Amazing!'s big view. The computer's routes are stand-ins noting each call; the
// live view's screen is never drawn.
const api = vi.hoisted(() => ({ calls: [], answers: new Map(), fail: null, stream: null }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  api.stream = {
    state: ref("awake"), off: ref(null), error: ref(""), start: ref(null), heard: ref(true), url: ref(""),
    link: ref({ status: "open", attempt: 1 }), learned: () => {}, reconnect: () => {}, connected: ref(true)
  };
  const answer = (call, chatId) => {
    api.calls.push([call, chatId]);
    if (api.fail) return Promise.reject(api.fail);
    return Promise.resolve(api.answers.get(call) ?? { state: "asleep", url: "", error: "", signIns: [], control: null });
  };
  return {
    computerApi: {
      status: (chatId) => answer("status", chatId),
      wake: (chatId, options) => answer(options?.auto ? "auto-wake" : "wake", chatId),
      sleep: (chatId) => answer("sleep", chatId)
    },
    useComputerStream: () => api.stream,
    afterStateChange: () => ""
  };
});
vi.mock("../../src/components/mercbot/sharedScreen.js", () => ({ useSharedScreen: () => api.stream }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { name: "MercbotVncScreen", render: () => null } }));
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null }));
const { default: MercbotChatComputer } = await import("../../src/components/mercbot/MercbotChatComputer.vue");
const { default: MercbotChatComputers } = await import("../../src/components/mercbot/MercbotChatComputers.vue");
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const KITCHEN = { id: "9", kind: "public", title: "Kitchen reno", directBotId: null, people: [{ userId: "2", name: "Ben Rossi" }], bots: [CHEF], leaderBotId: "7" };
const status = (extra = {}) => ({ state: "awake", url: "", error: "", signIns: [], control: null, start: null, off: null, ...extra });
const STARTING = { id: "4", phase: "desktop", step: 3, steps: 4, startedAt: "2026-12-22T10:00:00.000Z", now: "2026-12-22T10:00:20.000Z", boundMs: 90000 };
const ANNA_HAS_IT = { userId: "1", name: "Anna Rossi", since: "2026-12-22T09:00:00.000Z" };

beforeEach(() => {
  api.calls = [];
  api.answers = new Map();
  api.fail = null;
  api.stream.state.value = "awake";
  api.stream.off.value = null;
});

/** The panel for KITCHEN with `props`, as drawn, and what it told its parent (`told`). */
async function panel(props = {}) {
  const told = [];
  const on = (name) => (payload) => told.push(payload === undefined ? [name] : [name, payload]);
  const view = await renderedWithPresses(MercbotChatComputer, {
    chat: KITCHEN, me: "2", homeName: "Rossi family", ...props,
    onOpenLive: on("open-live"), onTurnOn: on("turn-on"), onTurnOff: on("turn-off")
  });
  const pills = view.drawn.filter((each) => each.name === "MercbotPill").map((each) => each.words);
  const stateLine = /mb-chat-computer__state">([^<]*)</u.exec(view.html)?.[1]?.trim();
  return { ...view, told, pills, stateLine };
}

describe("Classic's panel says whether the computer is on", () => {
  it("Off, with Turn on beside Watch", async () => {
    const { stateLine, pills } = await panel({ status: status({ state: "asleep" }) });
    expect([stateLine, pills.includes("Turn on"), pills.includes("Turn off")]).toEqual(["Off", true, false]);
  });

  it("Starting…, with its step, and Turn off", async () => {
    const { stateLine, pills } = await panel({ status: status({ state: "waking", start: STARTING }) });
    expect([stateLine, pills.includes("Turn on"), pills.includes("Turn off")]).toEqual(["Starting… Starting the desktop, step 3 of 4", false, true]);
  });

  it("Starting… with no step yet", async () => {
    expect((await panel({ status: status({ state: "waking" }) })).stateLine).toBe("Starting…");
  });

  it("On, with Turn off", async () => {
    const { stateLine, pills } = await panel({ status: status() });
    expect([stateLine, pills.includes("Turn on"), pills.includes("Turn off")]).toEqual(["On", false, true]);
  });

  it("holds Turn off while someone else is using it", async () => {
    const { drawn } = await panel({ status: status({ control: ANNA_HAS_IT }) });
    expect(drawn.find((each) => each.name === "MercbotPill" && each.words === "Turn off").props.disabled).toBe(true);
  });

  it("Turn on and Turn off tell the panel's parent", async () => {
    const off = await panel({ status: status({ state: "asleep" }) });
    pressOf(off.drawn, "MercbotPill", "Turn on")();
    const on = await panel({ status: status() });
    pressOf(on.drawn, "MercbotPill", "Turn off")();
    expect([off.told, on.told]).toEqual([[["turn-on", { chatId: "9" }]], [["turn-off", { chatId: "9" }]]]);
  });
});

describe("Watch on a computer that's off", () => {
  it("asks first, and turns it on to watch only when the person agrees", async () => {
    const { drawn, told, setup } = await panel({ status: status({ state: "asleep" }) });
    pressOf(drawn, "MercbotPill", "Watch")();
    expect([told, Boolean(setup.askingWatch)]).toEqual([[], true]);
    pressOf(drawn, "MercbotConfirmDialog", "Turn it on to watch?", "onConfirm")();
    expect(told).toEqual([["turn-on", { chatId: "9" }], ["open-live", { chatId: "9", control: false }]]);
  });

  it("opens at once on a computer that's on", async () => {
    const { drawn, told } = await panel({ status: status() });
    pressOf(drawn, "MercbotPill", "Watch")();
    expect(told).toEqual([["open-live", { chatId: "9", control: false }]]);
  });
});

describe("the panel's Turn on and Turn off", () => {
  /** The panel's container for KITCHEN, its status read, and the failures it reported. */
  async function computers() {
    const failures = [];
    const chat = { appendMessages: () => {}, reportFailure: (text) => failures.push(text) };
    const view = await renderedWithPresses(MercbotChatComputers, { chat: KITCHEN, me: "2", homeName: "Rossi family" }, {
      provide: { [MERCBOT_CHAT_KEY]: chat }, drive: nextTurn
    });
    return { ...view, failures };
  }

  it("Turn on is a person's own wake, and shows the computer's status it answers", async () => {
    const { drawn, setup } = await computers();
    api.answers.set("wake", status({ state: "waking" }));
    pressOf(drawn, "MercbotChatComputer", undefined, "onTurnOn")({ chatId: "9" });
    await nextTurn();
    expect([api.calls.slice(1), setup.status.state]).toEqual([[["wake", "9"]], "waking"]);
  });

  it("Turn off turns it off, and shows the computer's status it answers", async () => {
    const { drawn, setup } = await computers();
    api.answers.set("sleep", status({ state: "asleep", off: { userId: "2", at: "2026-12-22T10:00:00.000Z" } }));
    pressOf(drawn, "MercbotChatComputer", undefined, "onTurnOff")({ chatId: "9" });
    await nextTurn();
    expect([api.calls.slice(1), setup.status.state]).toEqual([[["sleep", "9"]], "asleep"]);
  });

  it("follows the computer's own state: a start that ends reads its status again, and the panel says On", async () => {
    api.stream.state.value = "waking";
    api.answers.set("status", status({ state: "waking", start: STARTING }));
    const chat = { appendMessages: () => {}, reportFailure: () => {} };
    const mounted = bareMountChild(MercbotChatComputers, () => ({ chat: KITCHEN, me: "2", homeName: "Rossi family" }), { [MERCBOT_CHAT_KEY]: chat });
    await nextTurn();
    api.answers.set("status", status({ state: "awake" }));
    api.stream.state.value = "awake";
    await nextTurn();
    const shown = mounted.state().status.state;
    mounted.unmount();
    expect([api.calls, shown]).toEqual([[["status", "9"], ["status", "9"]], "awake"]);
  });

  it("a Turn off refused says why", async () => {
    const { drawn, failures } = await computers();
    api.fail = Object.assign(new Error("Anna Rossi is using the computer. Wait until they hand it back."), { code: "computer_driven", status: 409 });
    pressOf(drawn, "MercbotChatComputer", undefined, "onTurnOff")({ chatId: "9" });
    await nextTurn();
    expect(failures).toEqual(["Anna Rossi is using the computer. Wait until they hand it back."]);
  });
});

describe("Classic's live view", () => {
  /** The full-size live view (not on a stage) of chat 9's computer, and what it told the shell. */
  async function live() {
    const told = [];
    const view = await renderedWithPresses(MercbotLiveView, {
      chatId: "9", onClose: () => told.push("close"), onMinimise: () => told.push("minimise")
    });
    return { ...view, told };
  }

  it("has labelled Make small and Turn off, and no corner icons", async () => {
    const { html, drawn } = await live();
    const pills = drawn.filter((each) => each.name === "MercbotPill").map((each) => each.words);
    expect([pills.includes("Make small"), pills.includes("Turn off"), /\$minimize|\$collapseContent|mb-live__minimise/u.test(html)]).toEqual([true, true, false]);
  });

  it("Make small shrinks it to the small picture beside the chats", async () => {
    const { drawn, told } = await live();
    pressOf(drawn, "MercbotPill", "Make small")();
    expect([told, api.calls]).toEqual([["minimise"], []]);
  });

  it("Turn off turns the computer off, then closes the view", async () => {
    const { drawn, told } = await live();
    pressOf(drawn, "MercbotPill", "Turn off")();
    await nextTurn();
    expect([told, api.calls]).toEqual([["close"], [["sleep", "9"]]]);
  });
});
