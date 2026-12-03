import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toChatRow } from "../../src/components/mercbot/chatDirectory.js";
import { setCurrentHome } from "../../src/components/mercbot/homeApi.js";
import { useArchivedChats } from "../../src/components/mercbot/useArchivedChats.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatMessages } from "../../src/components/mercbot/useChatMessages.js";

// What the open page reads when one send's news comes (D-15, Speed pass): the person's message, then the bot's reply,
// each told as news of the chat's messages. The chat open here, with its messages loaded, reads only what changed
// since its cursor, and the chat's row (its preview, the person's unread "@", a bot's waiting task) comes in the same
// answer, as the server words it: one read per news, never the chat again on its own. The routes are a stand-in that
// records each request and answers as the server does; the page's event stream is a stand-in the test sends news on.

const world = vi.hoisted(() => ({ requests: [], messages: [], rowReads: 0, place: { unread: false } }));
vi.mock("@jskit-ai/http-runtime/client", async (importOriginal) => ({ ...(await importOriginal()),
  createHttpClient: () => ({
    async request(url, { method = "GET" } = {}) {
      world.requests.push(`${method} ${url}`);
      const address = new URL(url, "http://localhost");
      const view = () => {
        world.rowReads += 1;
        const latest = world.messages.at(-1);
        return {
          id: "4", kind: "private", title: "Kitchen", everyone: false, archivedAt: null, directBotId: null, directPerson: null,
          people: [], bots: [], place: { pinPosition: null, ...world.place },
          lastActivityAt: latest.createdAt, latest: { ...latest, preview: latest.body.text }
        };
      };
      if (method === "POST") return {};
      if (address.pathname === "/api/w/rossi/chats/4") return { chat: view() };
      if (address.pathname === "/api/w/rossi/chats/4/messages") {
        const since = Number(address.searchParams.get("since") || 0);
        const answer = { messages: world.messages.filter((message) => Number(message.id) > since), cursor: String(world.messages.length), more: false };
        return address.searchParams.get("chat") === "1" ? { ...answer, chat: view() } : answer;
      }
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

const said = (id, role, text) => ({ id: String(id), kind: "text", role, body: { text }, createdAt: `2026-12-03T10:00:0${id}.000Z` });
/** What the news started finishes. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The shell's page with chat 4 open and its messages loaded, listening to its news. */
async function openChat() {
  world.messages = [said(1, "user", "Morning")];
  const chats = ref([toChatRow({ id: "4", kind: "private", title: "Kitchen", people: [], bots: [], place: { pinPosition: null }, latest: null })]);
  const store = useChatMessages({ chats, currentChatId: () => "4" });
  const working = [];
  useChatEvents({
    store,
    work: { chatFromServer: (read) => working.push(read.map((chat) => chat.id)), replyNews: () => {} },
    team: { load: async () => {}, loadBots: async () => {}, loadPeople: async () => {}, dropBot: () => {} },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: () => {},
    onRoom: () => {},
    archived: useArchivedChats({ store, count: 0 })
  });
  await store.loadMessages("4");
  return { chats, store, working, events: FakeEvents.opened.at(-1) };
}

beforeEach(() => {
  setCurrentHome("rossi");
  FakeEvents.opened.length = 0;
  world.requests.length = 0;
  world.rowReads = 0;
  world.place = { unread: false };
});

describe("one send's news in the chat open here (D-15)", () => {
  it("reads the chat's new messages with its row in one request per news: the message's, then the reply's", async () => {
    const { chats, store, working, events } = await openChat();
    world.requests.length = 0;
    world.rowReads = 0;

    world.messages.push(said(2, "user", "What's for dinner?"));
    events.send("messages", { chatId: 4 });
    await settled();
    world.messages.push(said(3, "bot", "Risotto."));
    world.place = { unread: true };
    events.send("messages", { chatId: 4 });
    await settled();

    expect(world.requests).toEqual([
      "GET /api/w/rossi/chats/4/messages?since=1&chat=1",
      "GET /api/w/rossi/chats/4/messages?since=2&chat=1",
      // The reply is someone else's: the open chat marks it read, as before.
      "POST /api/w/rossi/chats/4/read"
    ]);
    expect(world.rowReads, "the row as the server words it, once per news").toBe(2);
    expect(store.messagesByChat.value["4"].map((message) => message.body.text)).toEqual(["Morning", "What's for dinner?", "Risotto."]);
    expect(chats.value.map((chat) => [chat.id, chat.preview, chat.unread])).toEqual([["4", "Risotto.", false]]);
    expect(working, "its bots' work, from each row").toEqual([["4"], ["4"]]);
  });
});
