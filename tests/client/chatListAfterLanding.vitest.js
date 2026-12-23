import { ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Entering a room (plan item 14): the person's whole chat list read while a move plays (Mercbot's flight into the room),
// for news of a chat the page doesn't know or as a connection opens, goes on the page once the move has landed (morph.js
// movesLanded), as every row and door drawn from it is drawn again, a long frame mid-flight on a slow phone; with nothing
// playing, at once. The routes answer at once and the move lands when the test says.
const moves = vi.hoisted(() => ({ playing: false, land: null }));
const world = vi.hoisted(() => ({ mine: [] }));
vi.mock("../../src/components/mercbot/morph.js", async (importOriginal) => ({
  ...(await importOriginal()),
  movesLanded: () => (moves.playing ? new Promise((land) => { moves.land = land; }) : Promise.resolve())
}));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url) {
      const { pathname } = new URL(url, "http://localhost");
      if (pathname === "/api/w/rossi/chats") return { chats: world.mine, sections: [], next: null, archivedCount: 0 };
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
  })
}));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef({ id: "7", slug: "rossi" }), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);

/** A chat of the person's as the server lists it. */
const chatView = (id) => ({
  id, kind: "private", title: `Room ${id}`, everyone: false, archivedAt: null, directBotId: null, directPerson: null, people: [],
  bots: [], place: { pinPosition: null }, lastActivityAt: "2026-12-01T10:00:00.000Z", latest: null
});

/** The shell's page with chat 1 on its list, the news it hears, and the ids its list shows. */
async function openPage() {
  const chats = ref([toChatRow(chatView("1"))]);
  const store = useChatMessages({ chats, currentChatId: () => "" });
  useChatEvents({
    store,
    work: { chatFromServer: () => {}, replyNews: () => {} },
    team: { load: async () => {}, loadBots: async () => {}, loadPeople: async () => {}, dropBot: () => {} },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: async () => {},
    onRoom: () => {},
    archived: useArchivedChats({ store, count: 0 }),
    onConnected: () => {}
  });
  await streamsOpened();
  return { events: FakeEvents.opened.at(-1), listed: () => chats.value.map((chat) => chat.id) };
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
  world.mine = [chatView("1"), chatView("2")];
});
afterEach(() => Object.assign(moves, { playing: false, land: null }));

describe("the person's chat list read as Mercbot flies into a room", () => {
  it("goes in once the move has landed, read for a chat the page doesn't know", async () => {
    const { events, listed } = await openPage();
    moves.playing = true;
    events.send("messages", { chatId: 2 });
    await promiseSteps();
    const midFlight = listed();
    moves.land();
    await promiseSteps();
    expect([midFlight, listed()]).toEqual([["1"], ["1", "2"]]);
  });

  it("goes in once the move has landed, read as a connection opens", async () => {
    const { events, listed } = await openPage();
    moves.playing = true;
    events.send("open");
    await promiseSteps();
    const midFlight = listed();
    moves.land();
    await promiseSteps();
    expect([midFlight, listed()]).toEqual([["1"], ["1", "2"]]);
  });

  it("goes in at once when nothing moves", async () => {
    const { events, listed } = await openPage();
    events.send("messages", { chatId: 2 });
    await promiseSteps();
    expect([listed(), moves.land]).toEqual([["1", "2"], null]);
  });
});
