import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";

// News that one of the home's bots changed (renamed, a new face) reaches a page whose list has 300 chats, 3 of them
// holding that bot (Speed pass, M1-7): only those 3 are read again (GET /chats?hidden=1&ids=…), not the person's whole
// list a page at a time, and only their rows change, so the sidebar draws those 3 rows again, not all 300. The routes
// are a stand-in answering 100 chats to a page, as the server does, that records each request; it answers `ids` with
// those chats alone, or, as a server before it took `ids`, with every chat, of which the page keeps those it asked for.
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

class FakeEvents {
  static opened = [];
  constructor() {
    this.handlers = new Map();
    FakeEvents.opened.push(this);
  }
  addEventListener(type, handler) {
    this.handlers.set(type, handler);
  }
  close() {}
  send(type, data) {
    this.handlers.get(type)({ data: JSON.stringify(data) });
  }
}
vi.stubGlobal("EventSource", FakeEvents);

const HOLDING = ["7", "150", "260"];
const chatView = (id, botName) => ({
  id, kind: "public", title: `Room ${id}`, everyone: false, archivedAt: null, directBotId: null, directPerson: null, people: [],
  bots: HOLDING.includes(id) ? [{ botId: "9", name: botName, color: "#1E86FC" }] : [], place: { pinPosition: null },
  lastActivityAt: "2026-12-01T10:00:00.000Z", latest: null
});

/** A page whose list has 300 chats; bot 9, Otto, is in 3 of them, and is then renamed Ottilie. */
async function renamedBot() {
  world.mine = Array.from({ length: 300 }, (_, at) => String(at + 1));
  for (const id of world.mine) world.chats.set(id, chatView(id, "Otto"));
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
    archived: useArchivedChats({ store, count: 0 })
  });
  const before = new Map(chats.value.map((chat) => [chat.id, chat]));
  for (const id of HOLDING) world.chats.set(id, chatView(id, "Ottilie"));
  world.requests.length = 0;
  FakeEvents.opened.at(-1).send("bot", { botId: 9, change: "changed" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return {
    requests: [...world.requests],
    changedRows: chats.value.filter((chat) => before.get(chat.id) !== chat).map((chat) => chat.id),
    names: HOLDING.map((id) => chats.value.find((chat) => chat.id === id).bots[0].name),
    count: chats.value.length,
    teamRead: loadBots.mock.calls.length
  };
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
  world.takesIds = true;
});

describe("news that a bot changed, in a list of 300 chats with it in 3", () => {
  it("reads those 3 chats alone, in one request, and changes only their rows", async () => {
    expect(await renamedBot()).toEqual({
      requests: ["GET /api/w/rossi/chats?hidden=1&ids=7%2C150%2C260"],
      changedRows: HOLDING,
      names: ["Ottilie", "Ottilie", "Ottilie"],
      count: 300,
      teamRead: 1
    });
  });

  it("changes only those 3 rows when the server answers every chat", async () => {
    world.takesIds = false;
    const seen = await renamedBot();
    expect([seen.requests.length, seen.changedRows, seen.names, seen.count]).toEqual([3, HOLDING, ["Ottilie", "Ottilie", "Ottilie"], 300]);
  });
});
