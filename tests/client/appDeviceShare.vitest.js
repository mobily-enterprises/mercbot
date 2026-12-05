import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// What another app shares into Mercbot (D-133) opens a picker of the person's chats. With nothing listed, it says why: a
// person with no chats yet is told so, and "No chat by that name." is only for a search that found none.
// The address the app opened at (a test sets it), its ?go= dropped once done.
const opening = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", async () => {
  const { reactive } = await import("vue");
  return { useRoute: () => reactive({ query: { ...opening.query } }), useRouter: () => ({ replace: () => {} }) };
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

// A share past the service worker's cap (src/public/sw.js: 10 files, 100 MB) opens the app with ?go=share&refused=…:
// nothing of it was kept, and the person is told what one share takes, in Mercbot's own words whatever the address says.
describe("a share the app refused", () => {
  it("says how many files one share takes, and how much", () => {
    const said = [];
    for (const refused of ["files", "size", "<b>anything</b>"]) {
      opening.query = { go: "share", refused };
      const shown = bareMount(MercbotAppDevice, {
        newChat: () => {}, chats: [], selectChat: () => {}, openChatId: () => null, attach: () => {},
        onFailure: (error) => said.push(error.said)
      });
      shown.unmount();
    }
    opening.query = {};
    expect(said).toEqual([
      "Mercbot takes up to 10 files in one share. Share fewer from the other app.",
      "Mercbot takes up to 100 MB in one share. Share less from the other app.",
      "What you shared couldn't be read. Share it again from the other app."
    ]);
  });
});
