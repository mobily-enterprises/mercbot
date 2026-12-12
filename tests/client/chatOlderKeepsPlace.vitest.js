import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Scrolling near the top of a chat reads the page before and puts it above (D-112): the reader stays on the message they
// were reading, the same distance from the bottom as before the page came; and once another chat is open, the page that
// came for the chat before moves nothing. The panel's parts with screens of their own are stand-ins, and its scroller is
// a stand-in 100px from the top whose content grows by the page read.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
vi.mock("../../src/components/mercbot/useSelectionPill.js", async () => {
  const { ref } = await import("vue");
  return { useSelectionPill: () => ({ selectionPill: ref(null), addSelection: () => {} }) };
});
// No page lays the panel out here: nothing it watches the size of ever changes.
stubGlobalForFile("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");

const ANNA = { userId: "1", name: "Anna Rossi" };
const room = (id, title) => ({
  id, kind: "private", title, everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false,
  madeBy: "1", people: [ANNA], bots: []
});

/** The panel on Kitchen reno, scrolled 100px from the top of 2000px; each older page read adds 1500px when answered. */
function mountPanel() {
  const shell = reactive({ chat: room("9", "Kitchen reno"), reads: [] });
  const scroller = { scrollTop: 100, scrollHeight: 2000, clientHeight: 600, scrollTo() {} };
  const mounted = bareMountChild(MercbotChatPanel, () => ({
    chat: shell.chat, draft: "", messages: [], me: "1", columnWidth: 640, hasOlder: true,
    loadOlder: () => new Promise((resolve) => shell.reads.push(() => { scroller.scrollHeight += 1500; resolve(); })),
    findOlder: async () => ({}),
    loadThrough: async () => {}
  }));
  mounted.state().scroller = scroller;
  return { shell, scroller, panel: mounted.state, unmount: mounted.unmount };
}

describe("an older page read at the top of a chat", () => {
  it("keeps the reader on the message they were reading", async () => {
    const { shell, scroller, panel, unmount } = mountPanel();
    const reading = panel().readOlder();
    shell.reads[0]();
    await reading;
    expect([scroller.scrollHeight, scroller.scrollTop]).toEqual([3500, 1600]);
    unmount();
  });

  it("moves nothing once another chat is open", async () => {
    const { shell, scroller, panel, unmount } = mountPanel();
    const reading = panel().readOlder();
    shell.chat = room("12", "Garden");
    await promiseSteps();
    shell.reads[0]();
    await reading;
    expect([scroller.scrollHeight, scroller.scrollTop]).toEqual([3500, 100]);
    unmount();
  });
});
