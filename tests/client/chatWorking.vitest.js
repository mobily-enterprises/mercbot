import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatsApi } from "../../src/components/mercbot/chatsApi.js";
import { useChatEvents } from "../../src/components/mercbot/useChatEvents.js";
import { useChatWork } from "../../src/components/mercbot/useChatWork.js";

// A bot working in a chat shows on everyone's status line (R9), not only the asker's: the server tells each person in
// the chat ("working" events, chatSeats.js tell), and a page that didn't ask shows the asker's general wording, with
// the working bots' faces, until the last of them stops. The asker's own wording and a status a bot names stay. The
// status a bot names is the step its run is on (stepLine.js), which every tab of everyone in the chat follows as it
// changes, also a tab opened mid-run or back from a lost connection: it reads it with the chat (its bots' `working`).

vi.mock("vue", async (importOriginal) => ({ ...(await importOriginal()), onMounted: (run) => run(), onBeforeUnmount: () => {} }));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { list: vi.fn(), get: vi.fn(async () => ({ chat: { id: "4" } })) }, sleep: async () => {} }));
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
    return this.handlers.get(type)({ data: JSON.stringify(data) });
  }
}
vi.stubGlobal("EventSource", FakeEvents);

/**
 * A person's page in chat 4, its events and its working state. `chats` is the page's first list, as the shell reads it
 * (MercbotShell.vue: the server's whole word on which bots work where, and on what).
 */
function pageIn({ chats = null } = {}) {
  const store = {
    knowsChat: () => true,
    chatsNow: () => [],
    updateChat: vi.fn(),
    dropChat: vi.fn(),
    mergeChats: vi.fn(),
    messagesByChat: ref({ 4: [] }),
    // A catch-up asked for the chat's row brings it as the chat route answers it (useChatMessages.js).
    catchUp: vi.fn(async (chatId, { withChat = false } = {}) => (withChat ? (await chatsApi.get(chatId)).chat : null))
  };
  const work = useChatWork({ store });
  useChatEvents({
    store,
    work,
    team: { load: vi.fn(async () => {}), loadBots: vi.fn(), loadPeople: vi.fn(), dropBot: vi.fn() },
    onDropped: () => {},
    onComputer: () => {},
    onRooms: () => {},
    onRoom: () => {},
    archived: { archivedCount: ref(0), changed: async () => {}, counted: () => {} }
  });
  if (chats) work.chatFromServer(chats, { whole: true });
  const events = FakeEvents.opened.at(-1);
  const working = (botId, isWorking, status, at) =>
    events.send("working", { chatId: "4", botId, working: isWorking, ...(status ? { status, at } : {}) });
  return { work, events, working, line: () => work.workByChat.value["4"] || "", faces: () => work.speakersByChat.value["4"] || [] };
}

/** What each page shows: its status line and the faces of the bots working. */
const shown = (pages) => pages.map((page) => [page.line(), page.faces()]);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Chat 4 as the server reads it, its bot 7 working on `step` ({ status, at }) or, with null, not. */
const chatWith = (step) => ({ id: "4", bots: [{ botId: "7", working: step }] });
const AT = (seconds) => new Date(Date.UTC(2026, 10, 29, 10, 0, seconds)).toISOString();

beforeEach(() => {
  FakeEvents.opened.length = 0;
});

describe("a bot working, on the page of someone who didn't ask (R9)", () => {
  it("shows the bot working with the asker's wording, and clears once it stops", () => {
    const ben = pageIn();
    ben.working("7", true);
    expect([ben.line(), ben.faces()]).toEqual(["Thinking it over", ["7"]]);
    ben.working("7", false);
    expect([ben.line(), ben.faces()]).toEqual(["", []]);
  });

  it("stays while any bot still works, and clears when the last one stops", () => {
    const ben = pageIn();
    ben.working("7", true);
    ben.working("8", true);
    ben.working("7", false);
    expect([ben.line(), ben.faces()]).toEqual(["Thinking it over", ["8"]]);
    ben.working("8", false);
    expect(ben.line()).toBe("");
  });

  it("shows a status a bot names, which a later start without one doesn't replace", () => {
    const ben = pageIn();
    ben.working("7", true, "Learning the task");
    expect(ben.line()).toBe("Learning the task");
    ben.working("8", true);
    expect(ben.line()).toBe("Learning the task");
  });
});

describe("the asker's own page", () => {
  it("keeps its own wording as the work goes on", () => {
    const anna = pageIn();
    anna.work.setWork("4", "Writing a reply");
    anna.working("7", true);
    expect(anna.line()).toBe("Writing a reply");
  });
});

describe("every tab of everyone in the chat follows the bot's current step (R9)", () => {
  it("two people with two tabs each, one opened mid-run, show each step as it changes, and all clear when the reply lands", () => {
    // The server tells every page of each person in the chat (chatSeats.js tell: publishEach to its people).
    const [annaHere, annaThere, benHere] = [pageIn(), pageIn(), pageIn()];
    const pages = [annaHere, annaThere, benHere];
    let step = null;
    const tell = (isWorking, status = null, at = null) => {
      step = isWorking && status ? { status, at } : step;
      for (const page of pages) page.working("7", isWorking, status, at);
    };
    tell(true);
    tell(true, "Thinking it over…", AT(0));
    tell(true, "Opening facebook.com…", AT(2));
    expect(shown(pages)).toEqual(Array(3).fill(["Opening facebook.com…", ["7"]]));
    tell(true, "Still waiting for facebook.com to open (20 s)…", AT(22));
    expect(shown(pages)).toEqual(Array(3).fill(["Still waiting for facebook.com to open (20 s)…", ["7"]]));

    // Ben opens a second tab now: its first list says the bot works, and on what.
    const benThere = pageIn({ chats: [chatWith(step)] });
    pages.push(benThere);
    expect(shown([benThere])).toEqual([["Still waiting for facebook.com to open (20 s)…", ["7"]]]);
    expect(benThere.work.moodByChat.value["4"]).toBe("working");

    for (const [status, at] of [
      ["Still waiting for facebook.com to open (1 min)…", AT(62)],
      ["Reading the page…", AT(70)],
      ["Writing the reply…", AT(80)]
    ]) {
      tell(true, status, at);
      expect(shown(pages), status).toEqual(Array(4).fill([status, ["7"]]));
    }
    tell(false);
    expect(shown(pages)).toEqual(Array(4).fill(["", []]));
  });

  it("a tab that lost its connection catches up on reconnect: with the step the bot is on now, and with the end it missed", async () => {
    const page = pageIn();
    const reconnect = async () => {
      page.events.send("open");
      await flush();
    };
    page.events.send("open");
    page.working("7", true, "Opening facebook.com…", AT(2));

    chatsApi.list.mockResolvedValueOnce({ chats: [chatWith({ status: "Reading the page…", at: AT(70) })], startedAt: "1" });
    await reconnect();
    expect(shown([page])).toEqual([["Reading the page…", ["7"]]]);

    chatsApi.list.mockResolvedValueOnce({ chats: [chatWith(null)], startedAt: "2" });
    await reconnect();
    expect(shown([page])).toEqual([["", []]]);
  });

  it("a chat read older than what the tab heard leaves it as it is: a bot that stopped meanwhile, a step that moved on", async () => {
    const page = pageIn();
    page.working("7", true, "Writing the reply…", AT(80));
    // The reply lands: the tab reads the chat again, slowly, and hears the bot stop before the read comes back.
    let answer;
    chatsApi.get.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    page.events.send("messages", { chatId: "4" });
    page.working("7", false);
    answer({ chat: chatWith({ status: "Writing the reply…", at: AT(80) }) });
    await flush();
    expect(shown([page])).toEqual([["", []]]);

    // A new turn: a read that answers an older step than the one heard leaves the line on the newer.
    page.working("7", true, "Opening example.org…", AT(95));
    chatsApi.get.mockResolvedValueOnce({ chat: chatWith({ status: "Thinking it over…", at: AT(90) }) });
    page.events.send("chat", { chatId: "4", change: "renamed" });
    await flush();
    expect(shown([page])).toEqual([["Opening example.org…", ["7"]]]);
  });
});
