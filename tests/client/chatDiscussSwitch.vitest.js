import { h, reactive } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Discuss (D-115) from the composer: what's written becomes a discussion's question, and the composer clears once the
// card is there. The card can come after the person has moved to another chat: that chat's unsent text stays. This is
// the panel's half (its onDone clears its composer only if it still shows the chat asked in); the shell's half, the
// asked chat's saved draft let go, is useChatActions', in discussDrafts.vitest.js. The panel's parts with screens of
// their own are stand-ins.
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotTimeline.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPageView.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotCallBar.vue", () => none);
vi.mock("../../src/components/files/MercbotPlacePicker.vue", () => none);
// There's no page to select text in.
vi.mock("../../src/components/mercbot/useSelectionPill.js", async () => {
  const { ref } = await import("vue");
  return { useSelectionPill: () => ({ selectionPill: ref(null), addSelection: () => {} }) };
});
// No page lays the panel out here: nothing it watches the size of ever changes.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });

const { default: MercbotChatPanel } = await import("../../src/components/mercbot/MercbotChatPanel.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

const ANNA = { userId: "1", name: "Anna Rossi" };
const CHEF = { chatBotId: "70", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false };
const SHOPPER = { chatBotId: "80", botId: "8", name: "Shopper", color: "#2E7D32", shape: "storm", archived: false };
const room = (id, title) => ({
  id, kind: "private", title, everyone: false, directBotId: null, directPerson: null, archivedAt: null, visiting: false,
  madeBy: "1", people: [ANNA], bots: [CHEF, SHOPPER]
});

/** The panel as the shell holds it: the open chat and its draft, which the panel's update:draft writes. */
function mountPanel() {
  const shell = reactive({ chat: room("9", "Kitchen reno"), drafts: { 9: "Which oven?", 12: "" }, asked: [] });
  let instance = null;
  const mounted = bareMount({
    render: () => h(MercbotChatPanel, {
      chat: shell.chat,
      draft: shell.drafts[shell.chat.id],
      messages: [],
      me: "1",
      columnWidth: 640,
      loadOlder: async () => {},
      findOlder: async () => ({}),
      loadThrough: async () => {},
      "onUpdate:draft": (value) => { shell.drafts[shell.chat.id] = value; },
      onDiscuss: (asked) => shell.asked.push(asked),
      ref: (found) => { if (found) instance = found.$; }
    })
  });
  return { shell, panel: () => instance.setupState, unmount: mounted.unmount };
}

describe("Discuss from the composer", () => {
  it("clears the composer once the discussion's card is there", async () => {
    const { shell, panel, unmount } = mountPanel();
    panel().discuss();
    expect(shell.asked.map((asked) => asked.question)).toEqual(["Which oven?"]);
    shell.asked[0].onDone();
    await settle();
    expect(shell.drafts).toEqual({ 9: "", 12: "" });
    unmount();
  });

  it("keeps the unsent text of the chat the person moved to before the card came", async () => {
    const { shell, panel, unmount } = mountPanel();
    panel().discuss();
    shell.chat = room("12", "Garden");
    await settle();
    shell.drafts[12] = "Plant tomatoes";
    await settle();
    shell.asked[0].onDone();
    await settle();
    expect(shell.drafts[12]).toBe("Plant tomatoes");
    unmount();
  });
});
