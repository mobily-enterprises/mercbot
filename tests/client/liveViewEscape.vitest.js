import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Escape in the live view of a chat's computer: it hands control back when the person has it and the screen shows (not
// in a handover or while teaching, which end their own way); otherwise it closes the view. Minimised, the keys are the
// chats' again: Escape does nothing here. The page's key listener is a stand-in that keeps what the view listens with;
// the computer's routes and stream, and the screen, are stand-ins.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return { computerKey: (chatId) => String(chatId ?? ""), computerApi: { wake: () => Promise.resolve({}) }, useComputerStream: () => ({ state: ref("awake"), error: ref(""), learned() {}, reconnect() {} }), afterStateChange: () => "" };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/browser.js", () => ({ enterLandscapeFullScreen: () => {}, leaveLandscapeFullScreen: () => {}, isPhone: () => false, pageMediaQuery: () => null }));
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

let keys = null;
beforeEach(() => {
  keys = null;
  vi.stubGlobal("window", { addEventListener: (type, listener) => { if (type === "keydown") keys = listener; }, removeEventListener: () => {} });
});

/** The view with `props`, its screen showing or not, Escape pressed: what it told the shell, and whether it kept the key. */
function escape(props, { connected = true, key = "Escape" } = {}) {
  const told = [];
  const view = bareMount(MercbotLiveView, { chatId: "9", ...props, onHandBack: () => told.push("hand-back"), onClose: () => told.push("close") });
  view.setup.connected = connected;
  const event = { key, kept: false, preventDefault() { this.kept = true; }, stopPropagation() {} };
  keys(event);
  view.unmount();
  return [told, event.kept];
}

describe("Escape in the live view", () => {
  it("hands control back when the person has it and the screen shows", () => {
    expect(escape({ inControl: true })).toEqual([["hand-back"], true]);
  });

  it("closes the view when the screen isn't showing, with nothing to hand back", () => {
    expect(escape({ inControl: true }, { connected: false })).toEqual([["close"], true]);
  });

  it("closes the view in a handover, which ends with I'm done", () => {
    expect(escape({ inControl: true, handover: true })).toEqual([["close"], true]);
  });

  it("closes the view while teaching", () => {
    expect(escape({ inControl: true, teach: true, bot: { id: "8", name: "Shopper" } })).toEqual([["close"], true]);
  });

  it("closes the view when the person is only watching", () => {
    expect(escape({})).toEqual([["close"], true]);
  });

  it("does nothing, and leaves the key to the chats, when the view is minimised", () => {
    expect(escape({ inControl: true, minimised: true })).toEqual([[], false]);
  });

  it("does nothing on another key", () => {
    expect(escape({ inControl: true }, { key: "Enter" })).toEqual([[], false]);
  });
});
