import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { nextTurn } from "./settle.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Mark all seen's news (plan item 15): one "chat" event naming the rooms it read (`chatIds`, change "read") reads the
// rows of those this page lists again, in one read, and a read that fails leaves the page as it was, quietly (a row is
// read again on the next news). The routes are stand-ins that record each call; the stream is a stand-in.

vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { list: vi.fn(), get: vi.fn() } }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef(null), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);

/** The page listening to its news, listing chats 4 and 5. */
async function listening() {
  const known = new Set(["4", "5"]);
  const store = {
    knowsChat: (chatId) => known.has(chatId),
    chatOf: (chatId) => (known.has(chatId) ? { id: chatId } : null),
    chatsNow: () => [...known].map((id) => ({ id, directBotId: null, bots: [] })),
    updateChat: vi.fn(),
    dropChat: vi.fn(),
    mergeChats: vi.fn(),
    takeChats: vi.fn(),
    messagesByChat: ref({}),
    catchUp: vi.fn(async () => {})
  };
  const work = { replyNews: vi.fn(), chatFromServer: vi.fn() };
  useChatEvents({
    store,
    work,
    team: { load: vi.fn(async () => {}), loadBots: vi.fn(), loadPeople: vi.fn(), dropBot: vi.fn() },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: () => {},
    onRoom: () => {},
    archived: { archivedCount: ref(0), changed: vi.fn(async () => {}), counted: vi.fn() },
    onConnected: () => {}
  });
  await streamsOpened();
  return { store, events: FakeEvents.opened.at(-1) };
}

beforeEach(() => {
  vi.clearAllMocks();
  FakeEvents.opened.length = 0;
});

describe("news that Mark all seen read many rooms", () => {
  it("reads the listed ones again in one read, and nothing for a room this page doesn't list", async () => {
    chatsApi.list.mockResolvedValue({ chats: [{ id: "4", unread: false }, { id: "5", unread: false }] });
    const { store, events } = await listening();
    await events.send("chat", { chatIds: ["4", 5, "9"], change: "read" });
    await nextTurn();
    expect(chatsApi.list.mock.calls).toEqual([[{ hidden: true, ids: ["4", "5"] }]]);
    expect(store.takeChats).toHaveBeenCalledWith([{ id: "4", unread: false }, { id: "5", unread: false }]);
    expect(chatsApi.get).not.toHaveBeenCalled();
  });

  it("leaves the page as it was when that read fails, with nothing left unhandled", async () => {
    chatsApi.list.mockRejectedValue(Object.assign(new Error("Offline"), { status: 0 }));
    const { store, events } = await listening();
    await expect(events.send("chat", { chatIds: ["4"], change: "read" })).resolves.toBeDefined();
    await nextTurn();
    expect(store.takeChats).not.toHaveBeenCalled();
  });
});
