import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

// Entering a room (plan item 14): the doors and the picture first, the chat behind them. A chat's first read that comes
// back while a move plays (Mercbot's flight into the room, morph.js) is put on the page once the move has landed
// (movesPlayed), not in the middle of it, where drawing it took a long frame on a slow phone; one that comes back with
// nothing playing (before the flight starts, or in Classic, which has none) is put there at once. The read and the
// moves are the test's: each answers when the test says.
const read = { answer: null };
const moves = { land: null, playing: false };
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { messages: () => new Promise((answer) => { read.answer = answer; }) }
}));
vi.mock("../../src/components/mercbot/morph.js", async (importOriginal) => ({
  ...(await importOriginal()),
  movesPlayed: () => (moves.playing ? new Promise((land) => { moves.land = land; }) : Promise.resolve())
}));
const { useChatMessages } = await import("../../src/components/mercbot/useChatMessages.js");

const PAGE = { messages: [{ id: 1, body: { text: "Balloons in the hall?" } }], cursor: "c1", more: false };
/** A settled turn of the page's promises. */
const settle = () => new Promise((done) => setTimeout(done, 0));

describe("a chat's first read", () => {
  // Nothing is moving at each test's start, whatever the last one left.
  afterEach(() => {
    moves.playing = false;
    moves.land = null;
  });

  it("is put on the page only once the move playing as it comes back has landed", async () => {
    const store = useChatMessages({ chats: ref([]), currentChatId: () => "4" });
    const loading = store.loadMessages("4");
    await settle();
    moves.playing = true;
    read.answer(PAGE);
    await settle();
    const midFlight = store.messagesByChat.value["4"];
    moves.land?.();
    await loading;
    expect([midFlight, store.messagesByChat.value["4"].map((message) => message.id)]).toEqual([undefined, [1]]);
  });

  it("is put on the page at once when nothing is moving", async () => {
    const store = useChatMessages({ chats: ref([]), currentChatId: () => "5" });
    const loading = store.loadMessages("5");
    await settle();
    read.answer(PAGE);
    await settle();
    const shown = store.messagesByChat.value["5"]?.map((message) => message.id);
    await loading;
    expect(shown).toEqual([1]);
  });
});
