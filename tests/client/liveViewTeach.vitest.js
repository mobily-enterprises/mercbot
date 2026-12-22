import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// Teaching a task in the live view of a chat's computer: Start recording asks the server to start, and the view may
// close while it's still answering. A recording the closed view started is thrown away at once, and nothing goes on
// counting for it.
const teach = vi.hoisted(() => ({ starts: [], stops: [] }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: {
    teachStart: () => new Promise((resolve) => teach.starts.push(resolve)),
    teachStop: (chatId, botId, discard) => {
      teach.stops.push([chatId, botId, discard]);
      return Promise.resolve({});
    }
  }
}));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return {
    computerKey: (chatId) => String(chatId ?? ""),
    computerApi: { wake: () => Promise.resolve({}) },
    useComputerStream: () => ({ state: ref("awake"), url: ref(""), error: ref(""), learned() {}, reconnect() {} }),
    afterStateChange: () => ""
  };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/browser.js", () => ({
  enterLandscapeFullScreen: () => {},
  leaveLandscapeFullScreen: () => {},
  isPhone: () => false,
  pageMediaQuery: () => null
}));

const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

beforeEach(() => {
  teach.starts = [];
  teach.stops = [];
  vi.useFakeTimers();
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("teaching a task on a chat's computer", () => {
  const view = () => bareMount(MercbotLiveView, { bot: { id: "8", name: "Shopper" }, chatId: "9", teach: true });

  it("throws the recording away, and counts nothing, when the view closed while the server was starting it", async () => {
    const live = view();
    const started = live.setup.startRecording();
    live.unmount();
    teach.starts[0]();
    await started;
    await promiseSteps();
    expect(teach.stops).toEqual([["9", "8", true]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("records and counts while the view stays open", async () => {
    const live = view();
    const started = live.setup.startRecording();
    teach.starts[0]();
    await started;
    expect(live.setup.teachState).toBe("recording");
    vi.advanceTimersByTime(2000);
    expect(live.setup.elapsed).toBe(2);
    live.unmount();
    expect([teach.stops, vi.getTimerCount()]).toEqual([[["9", "8", true]], 0]);
  });
});
