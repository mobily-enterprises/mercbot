import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// A chat's first draw shows its newest 12 messages and puts the older ones in above a few a frame (timelineWindow.js),
// telling the panel how many still wait (`undrawn`, what timelineWindow.vitest.js proves it is told). While some wait, the
// column is short and its end sits near the scroller's top: that is not the reader near the top, so the panel reads no
// page before (readOlder) until every message it has is drawn. Opening a long chat reads its newest page alone;
// scrolling up afterwards reads the page before, and a window tall enough to show the whole page still reads it once
// the drawing is done, as an open always did. The panel's parts with screens of their own are stand-ins; its scroller
// is a stand-in 60 px a drawn message, keeping the reader's place as a browser's scroll anchoring does.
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

const ANNA = { userId: "1", name: "Anna Rossi" };
const room = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [ANNA], bots: [] };
const page = (from, count) => Array.from({ length: count }, (_, at) => ({ id: String(from + at), kind: "text", role: "user", authorUserId: "2", body: { text: `Line ${from + at}` } }));
const PAGE = 100;

/** The panel on a chat with older messages, in a window `clientHeight` px tall. */
function openPanel(clientHeight) {
  const shell = reactive({ messages: [], olderReads: 0 });
  const mounted = bareMountChild(MercbotChatPanel, () => ({
    chat: room,
    draft: "",
    messages: shell.messages,
    me: "1",
    columnWidth: 640,
    hasOlder: true,
    loadOlder: async () => { shell.olderReads += 1; },
    findOlder: async () => ({}),
    loadThrough: async () => {}
  }));
  const panel = mounted.state;
  let drawn = 0;
  const scroller = {
    scrollTop: 0,
    clientHeight,
    get scrollHeight() { return 60 * drawn + 600; },
    scrollTo({ top }) {
      this.scrollTop = Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight));
      panel().onScroll();
    }
  };
  panel().scroller = scroller;
  /** The page arrives, its newest 12 drawn and the rest waiting, as the timeline tells the panel. */
  async function arrive() {
    drawn = 12;
    panel().undrawn = PAGE - drawn;
    shell.messages = page(101, PAGE);
    await promiseSteps();
  }
  /** The older messages going in 3 a frame until all are, each frame keeping the reader's place above them. */
  async function drawTheRest() {
    while (drawn < PAGE) {
      const more = Math.min(3, PAGE - drawn);
      drawn += more;
      panel().undrawn = PAGE - drawn;
      scroller.scrollTop = Math.min(scroller.scrollTop + 60 * more, Math.max(0, scroller.scrollHeight - scroller.clientHeight));
      panel().onScroll();
      await promiseSteps();
    }
  }
  return { shell, scroller, arrive, drawTheRest, unmount: mounted.unmount };
}

describe("opening a chat with older messages, newest first", () => {
  it("reads no page before while its older messages are still going in, and reads it when the reader scrolls up", async () => {
    const { shell, scroller, arrive, drawTheRest, unmount } = openPanel(800);
    await arrive();
    // Its newest 12 at their end: 1320 px of column in an 800 px window, 520 px from the top.
    const opened = [scroller.scrollTop, shell.olderReads];
    await drawTheRest();
    const whole = [scroller.scrollTop, shell.olderReads];
    scroller.scrollTo({ top: 0 });
    await promiseSteps();
    expect({ opened, whole, scrolledUp: shell.olderReads }).toEqual({ opened: [520, 0], whole: [5800, 0], scrolledUp: 1 });
    unmount();
  });

  it("reads the page before once every message is drawn, in a window tall enough to show them all", async () => {
    const { shell, arrive, drawTheRest, unmount } = openPanel(7000);
    await arrive();
    const opened = shell.olderReads;
    await drawTheRest();
    expect({ opened, whole: shell.olderReads }).toEqual({ opened: 0, whole: 1 });
    unmount();
  });
});
