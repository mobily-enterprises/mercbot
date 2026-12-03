import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// What another app shares into Mercbot (D-133) opens a picker of the person's chats. With nothing listed, it says why: a
// person with no chats yet is told so, and "No chat by that name." is only for a search that found none.
vi.mock("vue-router", async () => {
  const { reactive } = await import("vue");
  return { useRoute: () => reactive({ query: {} }), useRouter: () => ({ replace: () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotNotifyNudge.vue", () => ({ default: { render: () => null } }));
const { default: MercbotAppDevice } = await import("../../src/components/mercbot/MercbotAppDevice.vue");

const KITCHEN = { id: "9", kind: "public", title: "Kitchen reno", directBotId: null, people: [], bots: [], archivedAt: null };
const picker = (chats) => bareMount(MercbotAppDevice, { newChat: () => {}, chats, selectChat: () => {}, openChatId: () => null, attach: () => {} });

describe("the share picker with no chat to list", () => {
  it("says the person has no chats yet when they have none", () => {
    const shown = picker([]);
    expect(shown.setup.emptyWords).toBe("No chats yet.");
    shown.setup.sharedFilter = "kit";
    expect(shown.setup.emptyWords).toBe("No chats yet.");
    shown.unmount();
  });

  it("says no chat has that name only for a search that found none", () => {
    const shown = picker([KITCHEN]);
    expect(shown.setup.emptyWords).toBe("");
    shown.setup.sharedFilter = "garden";
    expect(shown.setup.emptyWords).toBe("No chat by that name.");
    shown.unmount();
  });
});
