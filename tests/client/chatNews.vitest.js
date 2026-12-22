import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { nextTurn } from "./settle.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// What the open page reads from the chat routes when news comes (D-15, D-112): a chat's news reads that chat alone, its
// messages only from where they were read up to, and only messages in a chat the page doesn't know yet bring the whole
// list; the faded public rooms take the one chat read in or out. The
// routes are stand-ins that record each call; the page's event stream is a stand-in the test sends events on.

vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { list: vi.fn(), get: vi.fn() } }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef(null), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);

/**
 * The page's chats as useChatMessages keeps them, a stand-in recording what it's given, with chat 4's messages loaded.
 * `rows` are the listed chats' bots, by chat id.
 */
function storeWith(chatIds, rows = {}) {
  const known = new Set(chatIds);
  return {
    knowsChat: (chatId) => known.has(chatId),
    chatOf: (chatId) => (known.has(chatId) ? { id: chatId, ...rows[chatId] } : null),
    chatsNow: () => chatIds.map((id) => ({ id, directBotId: null, bots: [], ...rows[id] })),
    updateChat: vi.fn(),
    dropChat: vi.fn((chatId) => known.delete(chatId)),
    mergeChats: vi.fn(),
    takeChats: vi.fn(),
    messagesByChat: ref({ 4: [] }),
    catchUp: vi.fn(async () => {})
  };
}

/** The page listening to its news, with what it gave useChatEvents. */
async function listening(chatIds, rows, archivedCount = 0) {
  const store = storeWith(chatIds, rows);
  const dropped = [];
  const computers = [];
  const rooms = [];
  const page = {
    store,
    work: { replyNews: vi.fn(), chatFromServer: vi.fn() },
    team: { load: vi.fn(async () => {}), loadBots: vi.fn(), loadPeople: vi.fn(), dropBot: vi.fn() },
    onDropped: (chatId) => dropped.push(chatId),
    onComputer: (news) => computers.push(news),
    onRooms: () => rooms.push("read"),
    onRoom: (chatId, chat) => rooms.push([chatId, chat]),
    // The person's archived chats (useArchivedChats): how often they're read again, and the counts lists said.
    archived: { archivedCount: ref(archivedCount), changed: vi.fn(async () => {}), counted: vi.fn() },
    onConnected: () => {}
  };
  const { computerNews } = useChatEvents(page);
  await streamsOpened();
  return { ...page, dropped, computers, rooms, computerNews, events: FakeEvents.opened.at(-1) };
}

beforeEach(() => {
  vi.clearAllMocks();
  FakeEvents.opened.length = 0;
});

describe("news of a chat's messages (D-15)", () => {
  it("reads only what changed in that chat, with that chat's row in the same read, and a chat not loaded here its row alone", async () => {
    const { store, work, events } = await listening(["4", "5"]);
    // Chat 4's messages are loaded here: its catch-up brings the row as the chat route answers it (useChatMessages.js).
    store.catchUp.mockResolvedValueOnce({ id: "4", title: "Kitchen", place: null });
    events.send("messages", { chatId: 4 });
    await nextTurn();
    expect(store.catchUp.mock.calls).toEqual([["4", { withChat: true }]]);
    expect(chatsApi.get).not.toHaveBeenCalled();
    expect(chatsApi.list).not.toHaveBeenCalled();
    expect(store.updateChat).toHaveBeenCalledWith({ id: "4", title: "Kitchen", place: null });
    expect(work.replyNews, "a reply waiting on the chat hears of it").toHaveBeenCalledWith("4");

    chatsApi.get.mockResolvedValue({ chat: { id: "5", title: "Shed", place: null } });
    events.send("messages", { chatId: 5 });
    await nextTurn();
    expect(store.catchUp, "chat 5's messages aren't loaded here").toHaveBeenCalledTimes(1);
    expect(chatsApi.get.mock.calls).toEqual([["5"]]);
    expect(store.updateChat).toHaveBeenCalledWith({ id: "5", title: "Shed", place: null });
  });

  it("brings the whole list for a chat the page doesn't know yet, with when that read began", async () => {
    chatsApi.list.mockResolvedValue({ chats: [{ id: "7", title: "New" }], sections: [], startedAt: 12, archivedCount: 3 });
    const { store, events, archived } = await listening(["4"]);
    events.send("messages", { chatId: "7" });
    await nextTurn();
    expect(chatsApi.list, "archived chats left out").toHaveBeenCalledWith({ hidden: true });
    expect(archived.counted, "and counted").toHaveBeenCalledWith(3);
    expect(chatsApi.get).not.toHaveBeenCalled();
    expect(store.catchUp).not.toHaveBeenCalled();
    expect(store.mergeChats, "with when the read began").toHaveBeenCalledWith([{ id: "7", title: "New" }], 12);
  });
});

describe("news that a chat changed (D-112)", () => {
  it("reads that chat alone", async () => {
    chatsApi.get.mockResolvedValue({ chat: { id: "4", title: "Renamed", place: null } });
    const { store, events } = await listening(["4", "5"]);
    events.send("chat", { chatId: 4, change: "renamed" });
    await nextTurn();
    expect(chatsApi.get.mock.calls).toEqual([["4"]]);
    expect(chatsApi.list).not.toHaveBeenCalled();
    expect(store.updateChat).toHaveBeenCalledWith({ id: "4", title: "Renamed", place: null });
    expect(store.catchUp, "its messages aren't read for it").not.toHaveBeenCalled();
  });

  it("takes it off the list once the person can no longer open it", async () => {
    const { store, dropped, events } = await listening(["4", "5"]);
    // Taken out of a private chat: reading it is refused.
    chatsApi.get.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
    events.send("chat", { chatId: "5", change: "members" });
    await nextTurn();
    expect([store.dropChat.mock.calls, dropped]).toEqual([[["5"]], ["5"]]);
  });

  it("keeps it on the list when reading it failed for any other reason", async () => {
    const { store, dropped, events } = await listening(["4", "5"]);
    chatsApi.get.mockRejectedValue(Object.assign(new Error("Bad gateway"), { status: 502 }));
    events.send("chat", { chatId: "4", change: "renamed" });
    await nextTurn();
    expect([chatsApi.get.mock.calls, store.dropChat.mock.calls, dropped]).toEqual([[["4"]], [], []]);
  });

  it("drops a deleted chat without reading it, and reads only the chat someone started with the person, which joins the list", async () => {
    chatsApi.get.mockResolvedValue({ chat: { id: "8", title: "Plans", place: { pinPosition: null } } });
    const { store, dropped, events } = await listening(["4"]);
    events.send("chat", { chatId: "4", change: "deleted" });
    expect([store.dropChat.mock.calls, dropped]).toEqual([[["4"]], ["4"]]);
    events.send("chat", { chatId: "8", change: "created" });
    await nextTurn();
    expect(chatsApi.get.mock.calls).toEqual([["8"]]);
    expect(chatsApi.list, "not the person's whole list").not.toHaveBeenCalled();
    expect(store.updateChat).toHaveBeenCalledWith({ id: "8", title: "Plans", place: { pinPosition: null } });
  });

  it("takes each chat's news into the faded public rooms as that chat is now, never reading them all again", async () => {
    const renamed = { id: "4", title: "Kitchen", place: { pinPosition: null } };
    const made = { id: "60", kind: "public", title: "Garden", place: null };
    chatsApi.get.mockImplementation(async (chatId) => ({ chat: { 4: renamed, 60: made }[chatId] }));
    const { store, rooms, events } = await listening(["4"]);
    events.send("chat", { chatId: "4", change: "renamed" });
    events.send("chat", { chatId: "60", change: "created" });
    events.send("chat", { chatId: "61", change: "deleted" });
    await nextTurn();
    expect(rooms, "no whole read of the rooms").toEqual([["61", null], ["4", renamed], ["60", made]]);
    expect(store.updateChat.mock.calls, "a room the person isn't in stays off their list").toEqual([[renamed]]);
  });
});

describe("news that one of the person's chats was archived, unarchived or deleted (D-101)", () => {
  it("reads the archived chats' count again, never for a room the person isn't in or a chat in use deleted", async () => {
    chatsApi.get.mockImplementation(async (chatId) => ({ chat: { id: chatId, title: "Plans", place: chatId === "60" ? null : {}, archivedAt: "2026-12-01" } }));
    const { events, archived } = await listening(["4", "5"], { 5: { archivedAt: "2026-12-01" } });
    events.send("chat", { chatId: "4", change: "archived" });
    events.send("chat", { chatId: "60", change: "archived" });
    events.send("chat", { chatId: "4", change: "renamed" });
    await nextTurn();
    expect(archived.changed, "the person's own chat archived").toHaveBeenCalledTimes(1);
    events.send("chat", { chatId: "5", change: "unarchived" });
    events.send("chat", { chatId: "5", change: "deleted" });
    await nextTurn();
    expect(archived.changed, "and unarchived, and an archived chat deleted").toHaveBeenCalledTimes(3);
    events.send("chat", { chatId: "4", change: "deleted" });
    events.send("chat", { chatId: "61", change: "deleted" });
    await nextTurn();
    expect(archived.changed, "a chat in use, or one unknown while they have no archived chats").toHaveBeenCalledTimes(3);
  });
});

describe("news of the home's bots and of a chat's computer", () => {
  it("reads the team's bots, not the chats, and counts each chat's computer news, with who has it now (D16, D-197)", async () => {
    const { team, computers, computerNews, events } = await listening(["4"]);
    events.send("bot", { botId: 9, change: "updated" });
    events.send("bot", { botId: 9, change: "deleted" });
    expect([team.loadBots.mock.calls.length, team.dropBot.mock.calls]).toEqual([1, [["9"]]]);
    expect([chatsApi.list.mock.calls.length, chatsApi.get.mock.calls.length]).toEqual([0, 0]);
    events.send("computer", { chatId: 4, control: { userId: 2, since: "2026-11-22T10:00:00.000Z", name: "Ben Rossi" } });
    events.send("computer", { chatId: 4, control: null });
    events.send("computer", { chatId: 5 });
    expect(computerNews.value).toEqual({ 4: 2, 5: 1 });
    expect(computers, "a person's id, or null once its leader has it back").toEqual([
      { chatId: "4", control: "2" }, { chatId: "4", control: null }, { chatId: "5", control: null }
    ]);
  });
});

describe("news of a bot a listed chat holds", () => {
  it("reads the chats holding the bot again, once each, since its row or title shows the bot's name and face, and not the whole list", async () => {
    chatsApi.list.mockResolvedValue({ chats: [], startedAt: 7 });
    const { store, events } = await listening(["4", "5"], { 4: { directBotId: "9" }, 5: { bots: [{ botId: "12" }] } });
    events.send("bot", { botId: 9, change: "updated" });
    events.send("bot", { botId: 12, change: "archived" });
    events.send("bot", { botId: 30, change: "updated" });
    await nextTurn();
    expect([chatsApi.list.mock.calls, store.takeChats.mock.calls, store.mergeChats.mock.calls.length]).toEqual([
      [[{ hidden: true, ids: ["4"] }], [{ hidden: true, ids: ["5"] }]], [[[]], [[]]], 0
    ]);
    expect(chatsApi.get).not.toHaveBeenCalled();
  });
});

describe("the list as a read answered it (D-15)", () => {
  /** A chat the person is in, as the server answers it. */
  const chatView = (id, title) => ({
    id, kind: "public", title, everyone: false, lastActivityAt: "2026-11-01T10:00:00Z", people: [], bots: [], place: { pinPosition: null }, latest: null
  });

  it("keeps a chat this page made after the read began, which that read couldn't know", async () => {
    const chats = ref([]);
    const store = useChatMessages({ chats, currentChatId: () => "4" });
    store.mergeChats([chatView("4", "Kitchen")]);
    const now = vi.spyOn(performance, "now").mockReturnValue(100);
    try {
      store.addChat(chatView("9", "Plans"));
      store.mergeChats([chatView("4", "Kitchen"), chatView("5", "Budget")], 50);
      expect(chats.value.map((chat) => chat.id), "a read begun before the chat was made").toEqual(["4", "5", "9"]);
      store.mergeChats([chatView("4", "Kitchen"), chatView("5", "Budget")]);
      expect(chats.value.map((chat) => chat.id), "a list read just now").toEqual(["4", "5"]);
      store.addChat(chatView("9", "Plans"));
      store.mergeChats([chatView("4", "Kitchen")], 150);
      expect(chats.value.map((chat) => chat.id), "a read begun after the chat was made").toEqual(["4"]);
    } finally {
      now.mockRestore();
    }
  });
});

// Two changes to one chat in quick succession (renamed, then renamed again) are each read; an older read that answers
// after the newer one is dropped, so the row keeps the newer answer. The archived chats are still read again for an
// archive the older read was for.
describe("news of one chat read twice, answered out of order", () => {
  it("keeps the newer answer", async () => {
    const answers = [];
    chatsApi.get.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const { store, events, rooms, archived } = await listening(["4"]);
    events.send("chat", { chatId: "4", change: "archived" });
    events.send("chat", { chatId: "4", change: "renamed" });
    answers[1]({ chat: { id: "4", title: "Pantry", place: {}, archivedAt: "2026-12-01T10:00:00Z" } });
    await nextTurn();
    answers[0]({ chat: { id: "4", title: "Kitchen", place: {}, archivedAt: null } });
    await nextTurn();
    expect(store.updateChat.mock.calls).toEqual([[{ id: "4", title: "Pantry", place: {}, archivedAt: "2026-12-01T10:00:00Z" }]]);
    expect(rooms).toEqual([["4", { id: "4", title: "Pantry", place: {}, archivedAt: "2026-12-01T10:00:00Z" }]]);
    expect(archived.changed).toHaveBeenCalledTimes(1);
  });
});

// A page's first connection, or one after a drop, catches up with the whole list (D-19), and with the real store: chat
// 4, open here, archived meanwhile (2026-12-15).
describe("the list a connection catches up with", () => {
  const chatView = (archivedAt) => ({
    id: "4", kind: "public", title: "Kitchen", everyone: false, lastActivityAt: "2026-11-01T10:00:00Z", people: [], bots: [], place: { pinPosition: null }, latest: null, archivedAt
  });

  /** The page's real store with chat 4 in use, listening, its list reads each answered by the test. */
  async function caughtUp() {
    const chats = ref([]);
    const store = useChatMessages({ chats, currentChatId: () => "4" });
    store.mergeChats([chatView(null)]);
    const lists = [];
    chatsApi.list.mockImplementation(() => {
      const startedAt = performance.now();
      return new Promise((resolve) => lists.push((answer) => resolve({ ...answer, startedAt })));
    });
    useChatEvents({
      store,
      work: { replyNews: vi.fn(), chatFromServer: vi.fn() },
      team: { load: vi.fn(async () => {}) },
      onDropped: () => {},
      onComputer: () => {},
      onRooms: () => {},
      onRoom: () => {},
      archived: { archivedCount: ref(0), changed: vi.fn(async () => {}), counted: vi.fn() },
      onConnected: () => {}
    });
    await streamsOpened();
    const events = FakeEvents.opened.at(-1);
    events.send("open");
    return { store, lists, events };
  }

  // The archive's news came before the stream opened, so only the list tells of it, by leaving the chat out.
  it("reads a chat it no longer has as its missed news would have, so an archived one stays, archived", async () => {
    chatsApi.get.mockResolvedValue({ chat: chatView("2026-12-15T10:00:00Z") });
    const { store, lists } = await caughtUp();
    lists[0]({ chats: [], archivedCount: 1 });
    await nextTurn();
    expect([chatsApi.get.mock.calls, store.chatOf("4")?.archivedAt]).toEqual([[["4"]], "2026-12-15T10:00:00Z"]);
  });

  // The list was sent before the archive and answered after the archive's news read the chat archived.
  it("keeps a chat read since the list was sent as that newer read has it", async () => {
    chatsApi.get.mockResolvedValue({ chat: chatView("2026-12-15T10:00:00Z") });
    const { store, lists, events } = await caughtUp();
    await events.send("chat", { chatId: "4", change: "archived" });
    expect(store.chatOf("4").archivedAt, "the newer read").toBe("2026-12-15T10:00:00Z");
    lists[0]({ chats: [chatView(null)], archivedCount: 0 });
    await nextTurn();
    expect(store.chatOf("4").archivedAt).toBe("2026-12-15T10:00:00Z");
  });
});
