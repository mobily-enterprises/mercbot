import { computed } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { botsApi } from "../../src/components/mercbot/botsApi.js";
import { hasItemMenu, useBotLibrary } from "../../src/components/mercbot/useBotLibrary.js";
import { promiseSteps } from "./settle.js";

// A bot card's Library offers Pin and a page's Delete only to one of the people of the chat each thing was made in:
// someone reading a public room without joining it is refused both (botLibrary.js writableChat, 403
// bots_chat_join_first), and the server marks each entry `inChat`. The bots routes are stand-ins.

vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  sleep: async () => {},
  botsApi: { library: vi.fn(), pinItem: vi.fn(), deletePage: vi.fn() }
}));

const titles = (items) => items.map((item) => (item.divider ? "—" : item.title));
const at = new Date("2026-12-20T10:00:00Z").toISOString();
const page = { kind: "page", path: "/files/shared/Pages/rota.md", name: "Rota", chatId: "5", messageId: "12", createdAt: at };
const picture = { kind: "picture", path: "/files/chat/Pictures/cake.png", name: "Cake", chatId: "5", messageId: "11", createdAt: at };
const button = { getBoundingClientRect: () => ({ left: 300, bottom: 120 }) };

beforeEach(() => {
  for (const call of Object.values(botsApi)) call.mockReset();
});

async function libraryOf(items) {
  botsApi.library.mockResolvedValue({ items });
  const library = useBotLibrary({
    bot: () => ({ id: "7", name: "Chef" }),
    tab: computed(() => "library"),
    activity: () => null,
    onFailure: (error) => { throw error; },
    onMessages: () => {}
  });
  await promiseSteps();
  return library;
}

describe("a bot's Library for someone not in the chat a thing was made in", () => {
  it("offers a page's Open and Share… but never Pin or Delete", async () => {
    const library = await libraryOf([{ ...page, inChat: false }]);
    library.openItemMenu({ type: "click", currentTarget: button }, library.libraryItems.value[0]);
    expect(titles(library.itemMenu.value.items)).toEqual(["Open", "Share…"]);
  });

  it("opens no menu for a file or picture, which only pins, and shows it no … button", async () => {
    const library = await libraryOf([{ ...picture, inChat: false }]);
    const item = library.libraryItems.value[0];
    library.openItemMenu({ type: "contextmenu", clientX: 40, clientY: 50, currentTarget: button }, item);
    expect(library.itemMenu.value.open).toBe(false);
    expect(hasItemMenu(item)).toBe(false);
  });

  it("still offers Pin and Delete to one of the chat's people", async () => {
    const library = await libraryOf([{ ...page, inChat: true }, { ...picture, inChat: true }]);
    const [shownPage, shownPicture] = library.libraryItems.value;
    library.openItemMenu({ type: "click", currentTarget: button }, shownPage);
    expect(titles(library.itemMenu.value.items)).toEqual(["Open", "Share…", "Pin", "—", "Delete"]);
    library.openItemMenu({ type: "click", currentTarget: button }, shownPicture);
    expect(titles(library.itemMenu.value.items)).toEqual(["Pin"]);
    expect(hasItemMenu(shownPicture)).toBe(true);
  });
});
