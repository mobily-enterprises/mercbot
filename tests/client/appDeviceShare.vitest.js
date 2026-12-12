import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { rendered } from "./ssrRendered.js";

// What another app shares into Mercbot (D-133) opens a picker of the person's chats. With nothing listed, it says why: a
// person with no chats yet is told so, and "No chat by that name." is only for a search that found none.
// The address the app opened at (a test sets it), its ?go= dropped once done.
const opening = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", async () => {
  const { reactive } = await import("vue");
  return { useRoute: () => reactive({ query: { ...opening.query } }), useRouter: () => ({ replace: () => {} }) };
});
vi.mock("../../src/components/mercbot/MercbotNotifyNudge.vue", () => ({ default: { render: () => null } }));
// The picker's dialog renders its content in place, as it does once it's open in a browser.
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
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

// The picker lists 50 chats at most; past them it says how many there are and to type a name, never a first 50 shown as
// all the person's chats (Review pass, 2026-12-11).
describe("the share picker with more chats than it lists", () => {
  const room = (index) => ({ ...KITCHEN, id: String(index), title: `Room ${index}` });

  it("lists the first 50 and says how many there are", async () => {
    const { text } = await rendered(MercbotAppDevice, {
      newChat: () => {}, chats: Array.from({ length: 60 }, (_, index) => room(index + 1)), selectChat: () => {}, openChatId: () => null, attach: () => {}
    }, (setup) => { setup.shared = { text: "A link", files: [] }; });
    expect([text.includes("Room 50 "), text.includes("Room 51 ")]).toEqual([true, false]);
    expect(text).toContain("Showing 50 of 60 chats. Type more of a chat's name to find it.");
  });

  it("finds a chat past the first 50 by its name, and says nothing of more then", async () => {
    const { text } = await rendered(MercbotAppDevice, {
      newChat: () => {}, chats: Array.from({ length: 60 }, (_, index) => room(index + 1)), selectChat: () => {}, openChatId: () => null, attach: () => {}
    }, (setup) => { setup.shared = { text: "A link", files: [] }; setup.sharedFilter = "Room 60"; });
    expect([text.includes("Room 60 "), text.includes("Showing")]).toEqual([true, false]);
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
