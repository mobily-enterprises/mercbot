import { h, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { FakeEvents, streamsOpened } from "./fakeEvents.js";

// Mercbot taking the person somewhere when they ask (go_to, plan item 19): his line's Open chip, or his nudge to the
// person's own pages, opens the place through the shell's own ways of opening it (openTarget.js), and a nudge acts only
// on the page that still shows the chat they asked in, with its composer empty and unfocused, in amazing mode, as a move
// he announces first ("Going to …", with Stay here: layerStack.js). The shell's ways are stand-ins that note each call.
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { list: vi.fn(async () => ({ chats: [], startedAt: "1", archivedCount: 0 })) } }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { ref: vueRef } = await vi.importActual("vue");
  return { homeChanges: vueRef(0), loadInvitations: async () => {}, useHomes: () => ({ current: vueRef({ id: "5", slug: "rossi" }), load: async () => {} }) };
});
const { actOnNudge, moveWords, openTarget } = await import("../../src/components/mercbot/openTarget.js");
const { useChatEvents } = await import("../../src/components/mercbot/useChatEvents.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");

/** The shell's ways of opening things, each noting what it was asked: `calls` in order. */
function shellWays({ amazing = true, openId = "87" } = {}) {
  const calls = [];
  const note = (name) => (...args) => { calls.push([name, ...args]); };
  const names = ["selectChat", "showPage", "openApp", "openHome", "roomCard", "details", "putFiles", "botCard", "personCard", "member",
    "peopleCard", "invite", "settings", "accounts", "connectApps", "menu", "account", "appsHome", "search", "findCard"];
  return { calls, ways: { amazing, currentChatId: () => openId, ...Object.fromEntries(names.map((name) => [name, note(name)])) } };
}

const LAUNCH = { target: "chat", params: { chatId: "88" } };

describe("go_to's places, opened", () => {
  it("opens a room, a den, a quiet corner, an app, a page and a home through the shell's own ways", () => {
    const { calls, ways } = shellWays();
    for (const open of [
      LAUNCH,
      { target: "den", params: { botId: "7" } },
      { target: "quiet", params: { userId: "2" } },
      { target: "app", params: { slug: "crm" } },
      { target: "page", params: { path: "chats/88/plan.html", botId: "7", chatId: "88" } },
      { target: "home", params: { slug: "bianchi" } }
    ]) expect(openTarget(open, ways)).toBe(true);
    expect(calls).toEqual([
      ["selectChat", "88"],
      ["selectChat", "bot:7"],
      ["selectChat", "person:2"],
      ["openApp", "crm"],
      ["showPage", { path: "chats/88/plan.html", botId: "7", chatId: "88" }],
      ["openHome", "bianchi"]
    ]);
  });

  it("opens nothing for a target it doesn't know", () => {
    const { calls, ways } = shellWays();
    expect([openTarget({ target: "attic", params: {} }, ways), calls]).toEqual([false, []]);
  });
});

describe("where Mercbot says he's going", () => {
  const names = {
    chatTitle: (chatId) => ({ 88: "Launch party" })[chatId] || "",
    botName: (botId) => ({ 7: "Penny" })[botId] || "",
    personName: (userId) => ({ 2: "Anna Rossi" })[userId] || "",
    homeName: (slug) => ({ bianchi: "Bianchi" })[slug] || ""
  };

  it("names each kind of place as his line does", () => {
    expect([
      moveWords(LAUNCH, names),
      moveWords({ target: "den", params: { botId: "7" } }, names),
      moveWords({ target: "quiet", params: { userId: "2" } }, names),
      moveWords({ target: "page", params: { path: "chats/88/plan.html" } }, names),
      moveWords({ target: "home", params: { slug: "bianchi" } }, names),
      moveWords({ target: "app", params: { slug: "crm" } }, names)
    ]).toEqual(["“Launch party”", "your chat with Penny", "your quiet corner with Anna Rossi", "the page plan.html", "the home “Bianchi”", "the app"]);
  });

  it("takes the words of his line once the page has it", () => {
    expect(moveWords({ target: "app", params: { slug: "crm" } }, names, "Went to the app “CRM”")).toBe("the app “CRM”");
  });
});

describe("a go_to nudge", () => {
  /** The page as a nudge finds it: the chat open, what's typed, whether the composer has the focus, and the mode. */
  function pageAt({ amazing = true, openId = "87", draft = "", focused = false } = {}) {
    const { calls, ways } = shellWays({ amazing, openId });
    const announced = [];
    const page = {
      amazing,
      currentChatId: () => openId,
      typing: () => Boolean(draft.trim()) || focused,
      open: (open) => openTarget(open, ways),
      announce: (place, go) => announced.push({ place, go }),
      words: (open) => moveWords(open, { chatTitle: () => "Launch party" })
    };
    return { page, calls, announced };
  }
  const NUDGE = { chatId: "87", open: LAUNCH, line: "line-1", homeId: "5" };

  it("on the page still in the chat asked from, composer empty and unfocused, announces the move, then goes", () => {
    const { page, calls, announced } = pageAt();
    expect(actOnNudge(NUDGE, page)).toBe("announced");
    expect([announced.map(({ place }) => place), calls]).toEqual([["“Launch party”"], []]);
    announced[0].go();
    expect(calls).toEqual([["selectChat", "88"]]);
  });

  it("is left as the line's chip on a page showing another chat", () => {
    const { page, calls, announced } = pageAt({ openId: "90" });
    expect([actOnNudge(NUDGE, page), announced, calls]).toEqual(["", [], []]);
  });

  it("is left as the line's chip while the person has something typed", () => {
    const { page, calls, announced } = pageAt({ draft: "and also" });
    expect([actOnNudge(NUDGE, page), announced, calls]).toEqual(["", [], []]);
  });

  it("is left as the line's chip while the composer has the focus", () => {
    const { page, calls, announced } = pageAt({ focused: true });
    expect([actOnNudge(NUDGE, page), announced, calls]).toEqual(["", [], []]);
  });

  it("is left as the line's chip in Classic", () => {
    const { page, calls, announced } = pageAt({ amazing: false });
    expect([actOnNudge(NUDGE, page), announced, calls]).toEqual(["", [], []]);
  });

  it("never acts on a Go in line, which is the person's to press", () => {
    const { page, calls, announced } = pageAt();
    expect([actOnNudge({ ...NUDGE, open: { ...LAUNCH, label: "Go in" } }, page), announced, calls]).toEqual(["", [], []]);
  });
});

describe("the home's news stream's nudges", () => {
  beforeEach(() => {
    FakeEvents.opened = [];
    vi.stubGlobal("EventSource", FakeEvents);
    setCurrentHome("rossi");
  });
  afterEach(() => vi.unstubAllGlobals());

  /** The shell's part that follows the news, its nudges noted. */
  function shellNews() {
    const heard = [];
    const page = bareMount({
      setup() {
        useChatEvents({
          store: { knowsChat: () => true, chatsNow: () => [], mergeChats: () => {}, messagesByChat: ref({}), catchUp: async () => null },
          work: { chatFromServer: () => {} },
          team: { load: async () => {} },
          onDropped: () => {},
          onComputer: () => {},
          onRooms: () => {},
          onRoom: () => {},
          onNudge: (news) => heard.push(news),
          archived: { archivedCount: ref(0), changed: async () => {}, counted: () => {} },
          onConnected: () => {}
        });
        return () => h("div");
      }
    });
    return { page, heard };
  }

  it("passes on a nudge for the home open here", async () => {
    const { page, heard } = shellNews();
    await streamsOpened();
    await FakeEvents.opened[0].send("nudge", { chatId: "87", open: LAUNCH, line: "line-1", homeId: "5" });
    expect(heard).toEqual([{ chatId: "87", open: LAUNCH, line: "line-1", homeId: "5" }]);
    page.unmount();
  });

  it("leaves another home's nudge alone", async () => {
    const { page, heard } = shellNews();
    await streamsOpened();
    await FakeEvents.opened[0].send("nudge", { chatId: "87", open: LAUNCH, line: "line-1", homeId: "6" });
    expect(heard).toEqual([]);
    page.unmount();
  });
});
