import { h, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A chat opens on its newest page, and scrolling near the top reads the page before (D-112). A read of one chat's older
// messages still going when the person moves to another chat doesn't hold the other chat back: scrolling up there reads
// its own older page at once. The panel's parts with screens of their own are stand-ins, and its scroller is a stand-in
// scrolled to the top.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("../../src/components/mercbot/useSelectionPill.js", async () => {
  const { ref } = await import("vue");
  return { useSelectionPill: () => ({ selectionPill: ref(null), addSelection: () => {} }) };
});
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

const ANNA = { userId: "1", name: "Anna Rossi" };
const room = (id, title) => ({
  id, kind: "private", title, everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false,
  madeBy: "1", people: [ANNA], bots: []
});

describe("older messages across a chat switch", () => {
  it("reads the next chat's older page while the chat before's is still loading, and that one's only once", async () => {
    const shell = reactive({ chat: room("9", "Kitchen reno"), reads: [] });
    let instance = null;
    const mounted = bareMount({
      render: () => h(MercbotChatPanel, {
        chat: shell.chat,
        draft: "",
        messages: [],
        me: "1",
        columnWidth: 640,
        hasOlder: true,
        loadOlder: () => new Promise((resolve) => shell.reads.push({ chatId: shell.chat.id, answer: resolve })),
        findOlder: async () => ({}),
        loadThrough: async () => {},
        ref: (found) => { if (found) instance = found.$; }
      })
    });
    const panel = () => instance.setupState;
    panel().scroller = { scrollTop: 0, scrollHeight: 2000, clientHeight: 600, scrollTo() {} };
    panel().readOlder();
    panel().readOlder();
    shell.chat = room("12", "Garden");
    await settle();
    panel().readOlder();
    expect(shell.reads.map((read) => read.chatId)).toEqual(["9", "12"]);
    shell.reads.forEach((read) => read.answer());
    await settle();
    mounted.unmount();
  });
});
