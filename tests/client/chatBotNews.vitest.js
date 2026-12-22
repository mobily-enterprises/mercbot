import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";
import { nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// News that one of the home's bots changed (renamed, a new face) reaches a page whose list has 300 chats, 3 of them
// holding that bot (Speed pass, M1-7): only those 3 are read again (GET /chats?hidden=1&ids=…), not the person's whole
// list a page at a time, and only their rows change, so the sidebar draws those 3 rows again, not all 300; a list of 5
// makes the same one request, and 250 chats holding it are read 100 ids to a request, in 3 (useChatEvents.js
// readChats), never one request each. The routes are a stand-in answering 100 chats to a page, as the server does,
// that records each request; it answers `ids` with those chats alone, or, as a server before it took `ids`, with every
// chat, of which the page keeps those it asked for.
const world = vi.hoisted(() => ({ requests: [], chats: new Map(), mine: [], takesIds: true }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, { method = "GET" } = {}) {
      world.requests.push(`${method} ${url}`);
      const address = new URL(url, "http://localhost");
      const after = address.searchParams.get("after");
      const asked = world.takesIds && address.searchParams.get("ids");
      const ids = asked ? world.mine.filter((id) => asked.split(",").includes(id)) : world.mine;
      const from = after ? ids.indexOf(after) + 1 : 0;
      const shown = ids.slice(from, from + 100);
      if (address.pathname === "/api/w/rossi/chats") return { chats: shown.map((id) => world.chats.get(id)), sections: [], next: from + 100 < ids.length ? shown.at(-1) : null };
      throw Object.assign(new Error("Not found"), { status: 404 });
    }
  })
}));
vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), useHomes: () => ({ current: vueRef(null), load: async () => {} }) };
});

stubGlobalForFile("EventSource", FakeEvents);

const HOLDING = ["7", "150", "260"];
const chatView = (id, botName, holding) => ({
  id, kind: "public", title: `Room ${id}`, everyone: false, archivedAt: null, directBotId: null, directPerson: null, people: [],
  bots: holding.includes(id) ? [{ botId: "9", name: botName, color: "#1E86FC" }] : [], place: { pinPosition: null },
  lastActivityAt: "2026-12-01T10:00:00.000Z", latest: null
});

/** A page whose list has `size` chats; bot 9, Otto, is in the chats `holding` (3 unless given), and is then renamed Ottilie. */
async function renamedBot(size = 300, holding = HOLDING) {
  world.mine = Array.from({ length: size }, (_, at) => String(at + 1));
  for (const id of world.mine) world.chats.set(id, chatView(id, "Otto", holding));
  const chats = ref(world.mine.map((id) => toChatRow(world.chats.get(id))));
  const store = useChatMessages({ chats, currentChatId: () => "" });
  const loadBots = vi.fn(async () => {});
  useChatEvents({
    store,
    work: { chatFromServer: () => {}, replyNews: () => {} },
    team: { load: async () => {}, loadBots, loadPeople: async () => {}, dropBot: () => {} },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: () => {},
    onRoom: () => {},
    archived: useArchivedChats({ store, count: 0 }),
    onConnected: () => {}
  });
  const before = new Map(chats.value.map((chat) => [chat.id, chat]));
  for (const id of holding) world.chats.set(id, chatView(id, "Ottilie", holding));
  await streamsOpened();
  world.requests.length = 0;
  FakeEvents.opened.at(-1).send("bot", { botId: 9, change: "changed" });
  await nextTurn();
  return {
    requests: [...world.requests],
    changedRows: chats.value.filter((chat) => before.get(chat.id) !== chat).map((chat) => chat.id),
    names: holding.map((id) => chats.value.find((chat) => chat.id === id).bots[0].name),
    count: chats.value.length,
    teamRead: loadBots.mock.calls.length
  };
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
  world.takesIds = true;
});

describe("news that a bot changed, in a list with it in 3 chats", () => {
  it("reads those 3 chats alone, in one request, and changes only their rows, in a list of 300", async () => {
    expect(await renamedBot()).toEqual({
      requests: ["GET /api/w/rossi/chats?hidden=1&ids=7%2C150%2C260"],
      changedRows: HOLDING,
      names: ["Ottilie", "Ottilie", "Ottilie"],
      count: 300,
      teamRead: 1
    });
  });

  it("makes the same one request in a list of 5 chats, changing only those 3 rows", async () => {
    expect(await renamedBot(5, ["2", "3", "5"])).toEqual({
      requests: ["GET /api/w/rossi/chats?hidden=1&ids=2%2C3%2C5"],
      changedRows: ["2", "3", "5"],
      names: ["Ottilie", "Ottilie", "Ottilie"],
      count: 5,
      teamRead: 1
    });
  });

  it("changes only those 3 rows of 300 when the server answers every chat", async () => {
    world.takesIds = false;
    const seen = await renamedBot();
    expect([seen.requests.length, seen.changedRows, seen.names, seen.count]).toEqual([3, HOLDING, ["Ottilie", "Ottilie", "Ottilie"], 300]);
  });
});

describe("news that a bot changed, in a list with it in 250 chats", () => {
  it("reads those 250 chats 100 to a request, in 3 requests, in a list of 300", async () => {
    const holding = Array.from({ length: 250 }, (_, at) => String(at + 1));
    const seen = await renamedBot(300, holding);
    const idsAsked = seen.requests.map((request) => new URL(request.slice("GET ".length), "http://localhost").searchParams.get("ids").split(",").length);
    expect([idsAsked, seen.changedRows.length, seen.names.filter((name) => name === "Ottilie").length]).toEqual([[100, 100, 50], 250, 250]);
  });
});
