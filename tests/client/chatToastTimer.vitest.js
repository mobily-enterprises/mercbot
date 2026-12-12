import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMountChild } from "./bareMount.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// The chat panel's toast (a step done, or something that didn't work) puts itself away 4 seconds after it shows, and a
// toast shown while one is up gets its own 4 seconds. The wait is the panel's own: it passes here on a moved clock. The
// panel's parts with screens of their own are stand-ins.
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

const CHAT = { id: "9", kind: "private", title: "Kitchen reno", everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false, madeBy: "1", people: [{ userId: "1", name: "Anna Rossi" }], bots: [] };

let panel = null;
beforeEach(() => {
  vi.useFakeTimers();
  panel = bareMountChild(MercbotChatPanel, () => ({
    chat: CHAT, draft: "", messages: [], me: "1", columnWidth: 640,
    loadOlder: async () => {}, findOlder: async () => ({}), loadThrough: async () => {}
  }));
});
afterEach(() => {
  panel.unmount();
  vi.useRealTimers();
});

describe("the chat panel's toast", () => {
  it("is still up 3999ms after it shows, and gone at 4 seconds", () => {
    panel.state().showToast("Version restored");
    vi.advanceTimersByTime(3999);
    const before = panel.state().toast;
    vi.advanceTimersByTime(1);
    expect([before, panel.state().toast]).toEqual(["Version restored", ""]);
  });

  it("shown while another is up, stays its own 4 seconds", () => {
    panel.state().showToast("Version restored");
    vi.advanceTimersByTime(3000);
    panel.state().showToast("That app couldn't open.", "error");
    vi.advanceTimersByTime(3999);
    const before = [panel.state().toast, panel.state().toastTone];
    vi.advanceTimersByTime(1);
    expect([before, panel.state().toast]).toEqual([["That app couldn't open.", "error"], ""]);
  });
});
