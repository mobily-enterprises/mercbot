import { h, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Opening a chat reads its newest page (100 messages) and shows its end. The first scroll to that end jumps there: a
// glide from the top would pass within 600 px of it, where the panel reads the page before (readOlder), and every open of
// a chat with older messages would read two pages, not one (Speed pass, M2-1). Messages after that still glide. The
// panel's parts with screens of their own are stand-ins; its scroller is a stand-in that scrolls as a browser does,
// telling the panel of each step of a smooth glide (from where it is to the end, in 10 steps) and of a jump's one step.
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
const room = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [ANNA], bots: [] };
const page = (from, count) => Array.from({ length: count }, (_, at) => ({ id: String(from + at), kind: "text", role: "user", authorUserId: "2", body: { text: `Line ${from + at}` } }));

describe("opening a chat with older messages", () => {
  it("reads its newest page alone: no page before while its end is first shown; a message after glides", async () => {
    const shell = reactive({ messages: [], olderReads: 0 });
    let instance = null;
    const mounted = bareMount({
      render: () => h(MercbotChatPanel, {
        chat: room,
        draft: "",
        messages: shell.messages,
        me: "1",
        columnWidth: 640,
        hasOlder: true,
        loadOlder: async () => { shell.olderReads += 1; },
        findOlder: async () => ({}),
        loadThrough: async () => {},
        ref: (found) => { if (found) instance = found.$; }
      })
    });
    const panel = () => instance.setupState;
    const scrolls = [];
    const scroller = {
      scrollTop: 0,
      clientHeight: 600,
      get scrollHeight() { return 60 * shell.messages.length + 600; },
      scrollTo({ top, behavior }) {
        scrolls.push(behavior);
        const to = Math.min(top, this.scrollHeight - this.clientHeight);
        const from = this.scrollTop;
        const steps = behavior === "smooth" ? 10 : 1;
        for (let step = 1; step <= steps; step += 1) {
          this.scrollTop = Math.round(from + ((to - from) * step) / steps);
          panel().onScroll();
        }
      }
    };
    panel().scroller = scroller;
    shell.messages = page(101, 100);
    await settle();
    expect([shell.olderReads, scrolls.at(-1), scroller.scrollTop]).toEqual([0, "auto", 6000]);
    shell.messages = [...shell.messages, ...page(201, 1)];
    await settle();
    expect([shell.olderReads, scrolls.at(-1), scroller.scrollTop]).toEqual([0, "smooth", 6060]);
    mounted.unmount();
  });
});
