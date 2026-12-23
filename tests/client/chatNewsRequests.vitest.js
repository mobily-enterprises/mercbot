import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { toChatRow, withFadedRoom } from "../../src/components/mercbot/chatDirectory.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// What an open page asks the chat routes when news of chats comes (D-15, D-112), counted at a home of a few chats and
// at one of hundreds: each chat's news reads that chat alone, and the public rooms the person isn't in (listed faded)
// take that one chat in or out, so neither the person's whole list nor every page of the home's public rooms is read
// again for it. The routes are a stand-in answering a page at a time, as the server does (100 to a page), that records
// each request; the page wires the faded rooms as the shell does (MercbotShell.vue).

const world = vi.hoisted(() => ({ requests: [], chats: new Map(), mine: [], faded: [] }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, { method = "GET" } = {}) {
      world.requests.push(`${method} ${url}`);
      const address = new URL(url, "http://localhost");
      const after = address.searchParams.get("after");
      const page = (ids) => {
        const from = after ? ids.indexOf(after) + 1 : 0;
        const shown = ids.slice(from, from + 100);
        return { chats: shown.map((id) => world.chats.get(id)), sections: [], next: from + 100 < ids.length ? shown.at(-1) : null };
      };
      if (address.pathname === "/api/w/rossi/chats/public") return page(world.faded);
      if (address.pathname === "/api/w/rossi/chats") return page(world.mine);
      const id = address.pathname.match(/^\/api\/w\/rossi\/chats\/(\d+)$/u)?.[1];
      if (id && world.chats.has(id)) return { chat: world.chats.get(id) };
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
  })
}));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  // The page's home, "rossi", is home 7 of the person's homes.
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef({ id: "7", slug: "rossi" }), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);

/** A chat as the server answers it: the person's own (with their place in it), or a public room they aren't in. */
const chatView = (id, { place = null, kind = "public", archivedAt = null, title = `Room ${id}` } = {}) => ({
  id, kind, title, everyone: false, archivedAt, directBotId: null, directPerson: null, people: [], bots: [], place,
  lastActivityAt: "2026-12-01T10:00:00.000Z", latest: null
});

/** A home where the person is in `count` chats and `count` public rooms they aren't in are listed faded. */
function home(count) {
  world.chats.clear();
  world.mine = Array.from({ length: count }, (_, at) => String(at + 1));
  world.faded = Array.from({ length: count }, (_, at) => String(20000 - at));
  for (const id of world.mine) world.chats.set(id, chatView(id, { place: { pinPosition: null } }));
  for (const id of world.faded) world.chats.set(id, chatView(id));
}

/** The shell's page: its chats, its faded rooms as first read, and the news it hears. */
async function openPage() {
  const chats = ref(world.mine.map((id) => toChatRow(world.chats.get(id))));
  const store = useChatMessages({ chats, currentChatId: () => "" });
  const rooms = ref((await chatsApi.publicRooms()).chats.map(toChatRow));
  useChatEvents({
    store,
    work: { chatFromServer: () => {}, replyNews: () => {} },
    team: { load: async () => {}, loadBots: async () => {}, loadPeople: async () => {}, dropBot: () => {} },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: async () => { rooms.value = (await chatsApi.publicRooms()).chats.map(toChatRow); },
    onRoom: (chatId, chat) => { rooms.value = withFadedRoom(rooms.value, chatId, chat); },
    archived: useArchivedChats({ store, count: 0 }),
    onConnected: () => {}
  });
  await streamsOpened();
  return { chats, rooms, events: FakeEvents.opened.at(-1) };
}

/**
 * Six chats' news in a home of `count`: a public room made (the person isn't in it), one renamed, one the person
 * joined, one archived and one deleted, and a private room made with the person in it. Answers the requests the news
 * sent, the faded rooms' ids and whether the person's list has the two chats they're now in.
 */
async function newsIn(count) {
  home(count);
  const { chats, rooms, events } = await openPage();
  const [renamed, joined, archived, deleted] = world.faded;
  world.chats.set("30001", chatView("30001"));
  world.chats.set("30002", chatView("30002", { kind: "private", place: { pinPosition: null } }));
  world.chats.set(renamed, chatView(renamed, { title: "Garden" }));
  world.chats.set(joined, chatView(joined, { place: { pinPosition: null } }));
  world.chats.set(archived, chatView(archived, { archivedAt: "2026-12-01T11:00:00.000Z" }));
  world.chats.delete(deleted);
  world.faded = ["30001", ...world.faded.filter((id) => ![joined, archived, deleted].includes(id))];
  world.mine = [...world.mine, joined, "30002"];
  world.requests.length = 0;
  events.send("chat", { chatId: 30001, change: "created" });
  events.send("chat", { chatId: Number(renamed), change: "renamed" });
  events.send("chat", { chatId: Number(joined), change: "members" });
  events.send("chat", { chatId: Number(archived), change: "archived" });
  events.send("chat", { chatId: Number(deleted), change: "deleted" });
  events.send("chat", { chatId: 30002, change: "created" });
  // What the news started finishes.
  await nextTurn();
  const listed = new Set(chats.value.map((chat) => chat.id));
  return {
    requests: [...world.requests],
    faded: rooms.value.map((room) => room.id),
    renamedTitle: rooms.value.find((room) => room.id === renamed)?.title,
    inList: [joined, "30002"].map((id) => listed.has(id)),
    renamed, joined, archived, deleted
  };
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
});

describe("news of chats in a home of a few chats and in one of hundreds (D-15)", () => {
  it("reads each changed chat once, never the person's list or every page of the public rooms, at 5 as at 300", async () => {
    const few = await newsIn(5);
    const many = await newsIn(300);
    const asked = (news) => ["30001", news.renamed, news.joined, news.archived, "30002"].map((id) => `GET /api/w/rossi/chats/${id}`);
    expect(few.requests).toEqual(asked(few));
    expect(many.requests).toEqual(asked(many));
  });

  it("puts a public room made in the faded rooms and takes out the ones joined, archived or deleted", async () => {
    for (const count of [5, 300]) {
      const news = await newsIn(count);
      const kept = Array.from({ length: count }, (_, at) => String(20000 - at)).slice(4);
      expect(news.faded, `${count} rooms: as the server lists them now`).toEqual(["30001", news.renamed, ...kept]);
      expect(news.renamedTitle, "a renamed room shows its new name").toBe("Garden");
      expect(news.inList, "the room joined and the private room made are the person's").toEqual([true, true]);
    }
  });
});

describe("news of chats in another of the person's homes", () => {
  it("reads nothing for a chat of another home they have open, and this home's chat as before", async () => {
    home(5);
    const { chats, rooms, events } = await openPage();
    world.chats.set("30001", chatView("30001"));
    world.requests.length = 0;
    // Home 8's new room, its room renamed and its chat deleted: this page's routes would answer 404 for each.
    events.send("chat", { chatId: 40001, change: "created", homeId: "8" });
    events.send("chat", { chatId: 40002, change: "renamed", homeId: "8" });
    events.send("chat", { chatId: Number(world.mine[0]), change: "deleted", homeId: "8" });
    events.send("chat", { chatId: 30001, change: "created", homeId: "7" });
    await nextTurn();
    expect(world.requests).toEqual(["GET /api/w/rossi/chats/30001"]);
    expect(chats.value.map((chat) => chat.id), "this home's chats stay").toEqual(world.mine);
    expect(rooms.value.map((room) => room.id)[0], "this home's new public room is listed faded").toBe("30001");
  });
});

describe("a faded room's place in the list (withFadedRoom)", () => {
  const rooms = ["5", "4"].map((id) => toChatRow(chatView(id)));
  it("puts a public room the person isn't in first, or where it was", () => {
    expect(withFadedRoom(rooms, "9", chatView("9")).map((room) => room.id)).toEqual(["9", "5", "4"]);
    expect(withFadedRoom(rooms, "4", chatView("4", { title: "Shed" })).map((room) => [room.id, room.title])).toEqual([["5", "Room 5"], ["4", "Shed"]]);
  });

  it("takes out a room the person is in, an archived or private one, one with a person or a bot, and one gone", () => {
    const out = (chat) => withFadedRoom(rooms, "4", chat).map((room) => room.id);
    expect(out(chatView("4", { place: { pinPosition: null } }))).toEqual(["5"]);
    expect(out(chatView("4", { archivedAt: "2026-12-01T11:00:00.000Z" }))).toEqual(["5"]);
    expect(out(chatView("4", { kind: "private" }))).toEqual(["5"]);
    expect(out({ ...chatView("4"), directBotId: "7" })).toEqual(["5"]);
    expect(out({ ...chatView("4"), directPerson: { userId: "2", name: "Ben" } })).toEqual(["5"]);
    expect(out(null)).toEqual(["5"]);
  });
});
