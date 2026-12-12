import { describe, expect, it, vi } from "vitest";

// Find a room or chat in the file browser and the place picker (filePlaces.js useFilePlaces, D-47): a search the server
// couldn't answer finds nothing, never leaving the newest chats shown as if they matched, and the newest come back once
// the search is emptied. The places route is a stand-in: the newest places, and a search that fails.
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => ({
  ...(await original()),
  filesApi: {
    places: async (q = "") => {
      if (q) throw Object.assign(new Error("Network request failed."), { status: 0 });
      return { places: [
        { kind: "home" },
        { kind: "chat", chatId: "20", title: "Garden", private: false, direct: null, archived: false },
        { kind: "chat", chatId: "9", title: "Kitchen reno", private: true, direct: null, archived: false }
      ], more: true };
    }
  }
}));
const { useFilePlaces } = await import("../../src/components/files/filePlaces.js");

const chats = (places) => places.value.filter((item) => item.kind === "chat").map((item) => item.label);

describe("a place search that fails", () => {
  it("finds no chat", async () => {
    const { places, load, search } = useFilePlaces({ chat: () => null, chatBotId: () => null });
    await load();
    await search("trip");
    expect([chats(places), places.value.map((item) => item.key)]).toEqual([[], ["home", "db"]]);
  });

  it("shows the newest chats again once the search is emptied", async () => {
    const { places, load, search } = useFilePlaces({ chat: () => null, chatBotId: () => null });
    await load();
    await search("trip");
    await search("");
    expect(chats(places)).toEqual(["Garden", "Kitchen reno"]);
  });
});
