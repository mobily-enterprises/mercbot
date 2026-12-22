import { describe, expect, it } from "vitest";
import { roomCards, startedRoom } from "../../src/components/mercbot/roomStarted.js";

// A room a bot proposes on a card (start_room, D-122; amazing-journeys.md J16): Go ahead makes it, and in amazing mode
// the page takes the person in at once, as any room is gone into, rather than leaving her its Open the room. Only a card
// seen waiting in the chat she's in, and made while she watched: one done already as the chat opened takes no one anywhere.

const proposal = (id, room = "") => ({
  id, kind: "choice",
  body: { question: "Start the room?", action: { id: "start_room", args: { title: "Christmas market" } }, ...(room ? { done: { chatId: room } } : {}) }
});
const words = (id) => ({ id, kind: "text", body: { text: "Hello" } });

describe("a room a bot's card started", () => {
  it("is each room proposal in the chat, with the room it made once it's done", () => {
    expect(roomCards([words("1"), proposal("2"), proposal("3", "90")])).toEqual([{ id: "2", room: "" }, { id: "3", room: "90" }]);
  });

  it("is the room of a proposal seen waiting that is done now", () => {
    expect(startedRoom(roomCards([words("1"), proposal("2")]), roomCards([words("1"), proposal("2", "90"), words("4")]))).toBe("90");
  });

  it("is none for a proposal done already when first seen, one still waiting, or a chat with none", () => {
    expect([
      startedRoom([], roomCards([proposal("2", "90")])),
      startedRoom(roomCards([proposal("2")]), roomCards([proposal("2")])),
      startedRoom(roomCards([proposal("2", "90")]), roomCards([proposal("2", "90")])),
      startedRoom([], [])
    ]).toEqual(["", "", "", ""]);
  });
});
