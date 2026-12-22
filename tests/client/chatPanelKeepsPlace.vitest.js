import { reactive } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";
import { shellPreferences } from "../../src/components/mercbot/shellPreferences.js";

// Coming back to a chat keeps the person's place in it (amazing mode, plan item 9), through the whole chat panel: the
// panel's own move to the newest message as another chat opens never undoes the place given back. Classic still opens a
// chat at its newest message. The panel's parts with screens of their own are stand-ins, and its scroller is a stand-in
// that moves where it's told.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("../../src/components/mercbot/useSelectionPill.js", async () => {
  const { ref } = await import("vue");
  return { useSelectionPill: () => ({ selectionPill: ref(null), addSelection: () => {} }) };
});
stubGlobalForFile("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const room = (id) => ({
  id, kind: "private", title: `Room ${id}`, everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false,
  madeBy: "1", people: [{ userId: "1", name: "Anna Rossi" }], bots: []
});
const said = (id) => ({ id, kind: "message", role: "assistant", authorUserId: null, body: { text: id } });
const MESSAGES = { a: [said("a1"), said("a2")], b: [said("b1")] };

afterEach(() => {
  shellPreferences.mode = "classic";
});

/** Opens chat a, scrolls it up to 600, opens chat b, comes back to a: where a shows. */
async function backToChat(mode) {
  shellPreferences.mode = mode;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  const shell = reactive({ chat: room("a") });
  const mounted = bareMountChild(MercbotChatPanel, () => ({
    chat: shell.chat, draft: "", messages: MESSAGES[shell.chat.id], me: "1", columnWidth: 640,
    hasOlder: false, loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {}
  }));
  const panel = mounted.state;
  const element = {
    scrollTop: 0, scrollHeight: 2000, clientHeight: 500,
    scrollTo(options) { this.scrollTop = Math.min(options.top, this.scrollHeight - this.clientHeight); }
  };
  panel().scroller = element;
  await promiseSteps();
  element.scrollTop = 600;
  panel().updateScrollState();
  shell.chat = room("b");
  await promiseSteps();
  shell.chat = room("a");
  await promiseSteps();
  mounted.unmount();
  return element.scrollTop;
}

describe("the chat panel, coming back to a chat", () => {
  it("shows it where the person left it, in amazing mode", async () => {
    expect(await backToChat("amazing")).toBe(600);
  });

  it("opens it at its newest message in Classic, as before", async () => {
    expect(await backToChat("classic")).toBe(1500);
  });
});
