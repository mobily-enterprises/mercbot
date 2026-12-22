import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered, wordsIn } from "./ssrRendered.js";

// The live view of a chat's computer on a phone (D-201): its desktop is wide, so a phone held upright is asked to turn
// sideways, over the full view, never over the small picture beside the chats. The phone and its orientation are
// stand-ins: a portrait query whose matches the test turns; the computer's routes and stream, and the screen, are too.
const page = vi.hoisted(() => ({ portrait: null }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: {} }));
vi.mock("../../src/components/mercbot/computerApi.js", async () => {
  const { ref } = await import("vue");
  return { computerKey: (chatId) => String(chatId ?? ""), computerApi: { wake: () => Promise.resolve({}) }, useComputerStream: () => ({ state: ref("awake"), error: ref(""), learned() {}, reconnect() {} }), afterStateChange: () => "" };
});
vi.mock("../../src/components/mercbot/MercbotVncScreen.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/browser.js", () => ({
  enterLandscapeFullScreen: () => {},
  leaveLandscapeFullScreen: () => {},
  isPhone: () => true,
  pageMediaQuery: () => page.portrait
}));
const { default: MercbotLiveView } = await import("../../src/components/mercbot/MercbotLiveView.vue");

/** The view's words asking to turn the phone, and their role, as drawn `upright` and `minimised` on a phone. */
async function turnCard(minimised) {
  const { html } = await rendered(MercbotLiveView, { chatId: "9", minimised }, (view) => {
    view.phone = true;
    view.upright = true;
  });
  return [wordsIn(html, /class="mb-live__turn" role="status"/u)];
}

describe("the live view on a phone held upright", () => {
  it("knows the phone is upright, and when it's turned", () => {
    let turned = null;
    page.portrait = { matches: true, addEventListener: (_type, listener) => { turned = listener; }, removeEventListener: () => {} };
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
    // Minimised, so nothing asks the stand-in page to go full screen.
    const view = bareMount(MercbotLiveView, { chatId: "9", minimised: true });
    const before = [view.setup.phone, view.setup.upright];
    page.portrait.matches = false;
    turned();
    expect([before, view.setup.upright]).toEqual([[true, true], false]);
    view.unmount();
  });

  it("asks for the phone to be turned sideways over the full view", async () => {
    expect(await turnCard(false)).toEqual([["Turn your phone sideways The computer's screen is wide. Once it's across, pinch to zoom and move it with two fingers."]]);
  });

  it("asks nothing over the small picture beside the chats", async () => {
    expect(await turnCard(true)).toEqual([[]]);
  });
});
