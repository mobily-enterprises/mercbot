import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Teaching a task in the live view of a chat's computer: the timer (Stop recording) ends the recording and hands it to
// the bot (`taught`); a recording stops itself the same way at 10 minutes; × during a recording throws it away, handing
// nothing over. Counting stops with each. The wait is the view's own: it passes here on a moved clock. The teach routes
// are stand-ins noting each stop; the computer's routes and stream, and the screen, are stand-ins.
const teach = vi.hoisted(() => ({ stops: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    teachStart: () => Promise.resolve({}),
    teachStop: (chatId, botId, discard) => {
      teach.stops.push([chatId, botId, discard]);
      return Promise.resolve({});
    }
  }
}));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return { computerKey: (chatId) => String(chatId ?? ""), computerApi: { wake: () => Promise.resolve({}) }, useComputerStream: () => ({ state: ref("awake"), error: ref(""), learned() {}, reconnect() {} }), afterStateChange: () => "" };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null }));
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

beforeEach(() => {
  teach.stops = [];
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
});

/** The view teaching Shopper, recording: the view and how many times it handed a recording over. */
async function recording() {
  const taught = [];
  const view = bareMount(MercbotLiveView, { bot: { id: "8", name: "Shopper" }, chatId: "9", teach: true, onTaught: () => taught.push("taught") });
  await view.setup.startRecording();
  return { view, taught };
}

describe("a recording of a task", () => {
  it("is handed to the bot when the timer is pressed, and counting stops", async () => {
    const { view, taught } = await recording();
    vi.advanceTimersByTime(5000);
    view.setup.stopRecording();
    expect([taught, view.setup.teachState, vi.getTimerCount(), teach.stops]).toEqual([["taught"], "off", 0, []]);
    view.unmount();
  });

  it("is still recording at 9:59", async () => {
    const { view, taught } = await recording();
    vi.advanceTimersByTime(599999);
    expect([taught, view.setup.teachState, view.setup.timer]).toEqual([[], "recording", "9:59"]);
    view.unmount();
  });

  it("stops by itself at 10 minutes, handed to the bot once, and counting stops", async () => {
    const { view, taught } = await recording();
    vi.advanceTimersByTime(600000);
    expect([taught, view.setup.teachState, vi.getTimerCount()]).toEqual([["taught"], "off", 0]);
    view.unmount();
  });

  it("is thrown away by ×, handing nothing over, and counting stops", async () => {
    const { view, taught } = await recording();
    vi.advanceTimersByTime(5000);
    view.setup.dismissTeach();
    expect([taught, teach.stops, view.setup.teachState, vi.getTimerCount()]).toEqual([[], [["9", "8", true]], "off", 0]);
    view.unmount();
  });
});
