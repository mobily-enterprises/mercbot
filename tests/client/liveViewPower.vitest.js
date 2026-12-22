import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The big view of a chat's computer on Amazing!'s stage (plan item 13): its bar has two labelled buttons, "Make small",
// which puts it away and leaves the computer as it is, and "Turn off", which turns the computer off and then puts it away;
// a computer that's off says so, with Turn on, and nothing wakes it by itself. The computer's routes and its state are
// stand-ins (each call noted); its screen is never drawn.
const api = vi.hoisted(() => ({ calls: [], sleep: null, stream: null }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  api.stream = {
    state: ref("awake"), off: ref(null), error: ref(""), start: ref(null), heard: ref(true), url: ref(""),
    link: ref({ status: "open", attempt: 1 }), learned: () => {}, reconnect: () => {}, connected: ref(true)
  };
  return {
    computerApi: {
      wake: (chatId, options) => (api.calls.push(options ? ["wake", chatId, options] : ["wake", chatId]), Promise.resolve({})),
      sleep: (chatId) => (api.calls.push(["sleep", chatId]), api.sleep ? api.sleep() : Promise.resolve({ state: "asleep" })),
      retry: () => Promise.resolve({})
    },
    useComputerStream: () => api.stream,
    afterStateChange: (previous, current) => (current === "asleep" && previous && previous !== "asleep" ? "wake" : "")
  };
});
vi.mock("../../src/components/mercbot/sharedScreen.js", () => ({ useSharedScreen: () => api.stream }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { name: "MercbotVncScreen", render: () => null } }));
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null }));
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

beforeEach(() => {
  api.calls = [];
  api.sleep = null;
  api.stream.state.value = "awake";
  api.stream.off.value = null;
});

/** The staged big view of chat 9's computer as drawn, and what it told the shell (`told`). */
async function staged(props = {}) {
  const told = [];
  const view = await renderedWithPresses(MercbotLiveView, {
    chatId: "9", staged: true, ...props,
    onClose: () => told.push("close"), onMinimise: () => told.push("minimise"), onFailure: (error) => told.push(["failure", error.code])
  });
  return { ...view, told };
}

describe("the big view's bar", () => {
  it("has labelled Make small and Turn off buttons, and no corner icon", async () => {
    const { html, drawn } = await staged();
    const pills = drawn.filter((each) => each.name === "MercbotPill").map((each) => each.words);
    expect([pills.includes("Make small"), pills.includes("Turn off"), html.includes("mb-live__collapse")]).toEqual([true, true, false]);
  });

  it("Make small puts it away, and leaves the computer on", async () => {
    const { drawn, told } = await staged();
    pressOf(drawn, "MercbotPill", "Make small")();
    await nextTurn();
    expect([told, api.calls]).toEqual([["close"], []]);
  });

  it("Turn off turns the computer off, then puts it away", async () => {
    const { drawn, told } = await staged();
    pressOf(drawn, "MercbotPill", "Turn off")();
    expect(told, "it waits for the computer").toEqual([]);
    await nextTurn();
    expect([told, api.calls]).toEqual([["close"], [["sleep", "9"]]]);
  });

  it("a Turn off refused (someone else is using it) says why, and the view stays", async () => {
    api.sleep = () => Promise.reject(Object.assign(new Error("Carla is using the computer."), { code: "computer_driven" }));
    const { drawn, told } = await staged();
    pressOf(drawn, "MercbotPill", "Turn off")();
    await nextTurn();
    expect(told).toEqual([["failure", "computer_driven"]]);
  });
});

describe("a computer that's off on the big view", () => {
  it("says the computer is off, with Turn on", async () => {
    api.stream.state.value = "asleep";
    api.stream.off.value = { userId: "2", at: "2026-12-22T10:00:00.000Z" };
    const { text, drawn } = await staged();
    expect([text.includes("The computer is off"), drawn.some((each) => each.name === "MercbotPill" && each.words === "Turn on")]).toEqual([true, true]);
  });

  it("Turn on wakes it as a person's own Turn on", async () => {
    api.stream.state.value = "asleep";
    api.stream.off.value = { userId: "2", at: "2026-12-22T10:00:00.000Z" };
    const { drawn } = await staged();
    pressOf(drawn, "MercbotPill", "Turn on")();
    await nextTurn();
    expect(api.calls).toEqual([["wake", "9"]]);
  });

  it("starting, it doesn't say it's off: its screen shows the start's steps", async () => {
    api.stream.state.value = "waking";
    const { text } = await staged();
    expect(text.includes("The computer is off")).toBe(false);
  });
});

describe("the view's own wakes", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  });

  it("showing the computer wakes it only as a screen's own wake, which a computer turned off refuses", () => {
    const view = bareMount(MercbotLiveView, { chatId: "9", staged: true });
    view.unmount();
    expect(api.calls).toEqual([["wake", "9", { auto: true }]]);
  });

  it("a computer that stops while shown is woken again only when nobody turned it off", async () => {
    const view = bareMount(MercbotLiveView, { chatId: "9", staged: true });
    api.calls = [];
    api.stream.off.value = { userId: "2", at: "2026-12-22T10:00:00.000Z" };
    api.stream.state.value = "asleep";
    await nextTurn();
    expect(api.calls, "turned off: left off").toEqual([]);
    api.stream.off.value = null;
    api.stream.state.value = "awake";
    await nextTurn();
    api.stream.state.value = "asleep";
    await nextTurn();
    view.unmount();
    expect(api.calls).toEqual([["wake", "9", { auto: true }]]);
  });
});
