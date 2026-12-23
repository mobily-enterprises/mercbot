import { computed, nextTick, ref } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The Find card (amazing mode, plan item 39, design P12): one field over the home's rooms, apps, files and people and
// bots, from the search palette's own sources (paletteEntries.js, usePaletteSources.js), the results drawn as places and
// grouped by kind; the person's recent places before anything is typed; "Ask Mercbot" when nothing matches, which starts
// the composer with "Find …". Its result goes where the palette's goes, through the shell's one dispatcher; the menu's
// Find anything, the pocket's and Ctrl+K open it, and `openFind(query)` opens it already searching (show_card find).
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const server = vi.hoisted(() => ({ searched: [], narrowed: [], files: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { search: async (text, options) => { server.searched.push(text); server.narrowed.push(options?.only ?? null); return { routines: [], messages: [], files: server.files }; } }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { archived: async () => ({ chats: [] }), direct: () => new Promise(() => {}) } }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { installed: async () => ({ plugins: [{ id: "gmail", name: "Gmail", description: "Mail" }] }) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { list: async () => ({ apps: [{ id: "9", slug: "stock", name: "Stock counter" }] }) } }));

const { askLine, findGroups, placeLook, FIND_PER_GROUP } = await import("../../src/components/mercbot/findCard.js");
const { amazingActs } = await import("../../src/components/mercbot/amazingActs.js");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const { useAmazingShell } = await import("../../src/components/mercbot/useAmazingShell.js");
const { default: MercbotFindCard } = await import("../../src/components/mercbot/MercbotFindCard.vue");

const at = (minutes) => new Date(Date.UTC(2026, 11, 20, 12, minutes)).toISOString();
const KITCHEN = { id: "2", title: "Kitchen", bots: [], lastActivityAt: at(5) };
const STOCKROOM = { id: "3", title: "Stockroom", bots: [], lastActivityAt: at(9) };
const OLD = { id: "4", title: "Old kitchen", bots: [], archivedAt: at(1), lastActivityAt: at(1) };
const VISIT = { id: "6", title: "Kitchen visit", bots: [], visiting: true, lastActivityAt: at(30) };
const PENNY_DEN = { id: "7", title: "", directBotId: "11", bots: [{ id: "11", name: "Penny" }], lastActivityAt: at(3) };
const TOM_CORNER = { id: "8", title: "", directPerson: { userId: "21", name: "Tom" }, bots: [], lastActivityAt: at(2) };
const HOME = {
  me: "1",
  chats: [KITCHEN, STOCKROOM, OLD, VISIT, PENNY_DEN, TOM_CORNER],
  publicRooms: [{ id: "5", title: "Kitchen garden", bots: [] }, KITCHEN],
  bots: [{ id: "11", name: "Penny" }, { id: "12", name: "Kitty", archivedAt: at(0) }, { id: "13", name: "Stocky" }],
  people: [{ id: "1", name: "Kim (me)", roleLabel: "Owner" }, { id: "21", name: "Tom", roleLabel: "Member" }, { id: "22", name: "Kira", roleLabel: "Member" }],
  apps: [{ id: "gmail", name: "Gmail", description: "Mail" }],
  botApps: [{ id: "9", slug: "stock", name: "Stock counter" }, { id: "10", slug: "kv", name: "Kitchen view", kind: "view" }]
};
// The made files the server found for "sto".
const STOCK_FILES = [{ path: "stock.pdf", name: "Stock list.pdf", kind: "file", botName: "Penny", chatId: "3", botId: "11" }];
const titles = (groups) => groups.map((group) => [group.id, group.entries.map((entry) => entry.title)]);

// Each test starts with no search asked of the stand-in server and no files found, and leaves the shell's mode as it
// found it, with whatever it mounted taken away.
let host;
let modeBefore;
beforeEach(() => {
  server.searched = [];
  server.narrowed = [];
  server.files = [];
  modeBefore = shellPreferences.mode;
});
afterEach(() => {
  host?.unmount();
  host = null;
  shellPreferences.mode = modeBefore;
});

describe("what the Find card finds", () => {
  it("shows the person's recent places before anything is typed, never one put away or only visited", () => {
    expect(titles(findGroups({ ...HOME, query: "  " }))).toEqual([["recent", ["Stockroom", "Kitchen", "Penny", "Tom"]]]);
    expect(findGroups({ ...HOME, query: "" })[0].title).toBe("Recent places");
  });

  it("groups what matches by kind, rooms, apps, files, then people and bots, each the closest name first", () => {
    const groups = findGroups({ ...HOME, query: "Ki" });
    // The rooms the person is in first, then those put away or not joined, as the palette ranks them; a public room the
    // person isn't in says so, one put away says that, and an archived bot isn't found.
    expect(titles(groups)).toEqual([
      ["rooms", ["Kitchen", "Kitchen garden", "Old kitchen"]],
      ["people", ["Kira"]]
    ]);
    expect(groups[0].entries.map((entry) => entry.tag)).toEqual(["", "not in it", "archived"]);
    expect(titles(findGroups({ ...HOME, query: "sto", files: STOCK_FILES }))).toEqual([
      ["rooms", ["Stockroom"]],
      ["apps", ["Stock counter"]],
      ["files", ["Stock list.pdf"]],
      ["people", ["Stocky"]]
    ]);
  });

  it(`shows at most ${FIND_PER_GROUP} of a kind`, () => {
    const many = Array.from({ length: 9 }, (_unused, index) => ({ id: `r${index}`, title: `Room ${index}`, bots: [], lastActivityAt: at(index) }));
    expect(findGroups({ ...HOME, chats: many, query: "room" })[0].entries).toHaveLength(FIND_PER_GROUP);
  });

  it("finds nothing for a name nothing has, and asks Mercbot to find it", () => {
    expect(findGroups({ ...HOME, query: "zebra" })).toEqual([]);
    expect(askLine("  the Acme invoice ")).toBe("Find the Acme invoice");
  });

  it("draws each as a place: a room's scene, a corner, a den's bot, an app, a file, a bot or a person", () => {
    const looks = (query) => findGroups({ ...HOME, query }).flatMap((group) => group.entries.map((entry) => [entry.title, placeLook(entry)]));
    expect(looks("")).toEqual([["Stockroom", "scene"], ["Kitchen", "scene"], ["Penny", "den"], ["Tom", "quiet"]]);
    expect(looks("sto").filter(([title]) => title !== "Stock list.pdf")).toEqual([["Stockroom", "scene"], ["Stock counter", "botApp"], ["Stocky", "bot"]]);
    expect(findGroups({ ...HOME, query: "sto", files: STOCK_FILES }).find((group) => group.id === "files").entries.map(placeLook)).toEqual(["file"]);
    expect(looks("gma")).toEqual([["Gmail", "app"]]);
    expect(looks("tom")).toEqual([["Tom", "quiet"], ["Tom", "person"]]);
  });
});

describe("the Find card's own dispatching", () => {
  function acts() {
    const calls = [];
    const run = amazingActs({
      currentChatId: () => "2", selectChat: (id) => calls.push(`select ${id}`), openOwnChat: () => {}, openRoomCard: () => {}, cards: {},
      show: { menu: () => {}, rooms: () => {}, accounts: () => {}, files: () => {}, find: (query = "") => calls.push(`find "${query}"`), ask: (line) => calls.push(`ask ${line}`) },
      memberCards: { openBotCard: () => {}, openPersonCard: (id) => calls.push(`person card ${id}`) },
      askLeave: () => {},
      open: { search: () => calls.push("palette"), found: (entry) => calls.push(`found ${entry.key}`) }
    });
    return { run, calls };
  }

  it("opens the Find card for Find anything, never the palette, already searching when asked with words", () => {
    const { run, calls } = acts();
    run("search");
    run({ action: "search", query: "acme" });
    expect(calls).toEqual(['find ""', 'find "acme"']);
  });

  it("opens a person's card for a person, and goes where the palette goes for everything else", () => {
    const { run, calls } = acts();
    run({ action: "found", entry: { key: "person-21", kind: "person", person: { id: "21" } } });
    run({ action: "found", entry: { key: "chat-2", kind: "chat", chat: KITCHEN } });
    run({ action: "ask", line: "Find acme" });
    expect(calls).toEqual(["person card 21", "found chat-2", "ask Find acme"]);
  });
});

describe("the ways to the Find card", () => {
  it("is the pocket's Find anything, which picks what the menu's Find anything picks", async () => {
    const { default: MercbotPocket } = await import("../../src/components/mercbot/MercbotPocket.vue");
    const picked = [];
    const pocket = { homeName: "", homes: [], current: "", invitations: [], dark: false, waiting: [] };
    const { setup } = await renderedWithPresses(MercbotPocket, { part: "foot", pocket, onAct: (what) => picked.push(what) });
    setup.choose(setup.tiles.find((tile) => tile.title === "Find anything"));
    expect(picked).toEqual(["search"]);
  });
});

describe("the Find card in the shell", () => {
  function mountShell() {
    const calls = [];
    const draft = ref("");
    const own = { id: "1", directBotId: "5", bots: [] };
    host = bareMount({
      setup: () => useAmazingShell({
        team: { bots: ref([{ id: "5", name: "Mercbot", isMain: true }]), people: ref([]), botById: () => null },
        chats: ref([own]), publicRooms: ref([]), me: computed(() => "1"), manages: ref(false), archived: { load: async () => {} },
        currentChat: computed(() => own), currentChatId: () => "1", addressedChatId: ref("1"), moodByChat: ref({}), work: { speakersByChat: ref({}), stepsByChat: ref({}), workByChat: ref({}), worksFor: () => false }, chatPanel: ref({}),
        keepDirectChat: () => {}, selectChat: () => {}, reportFailure: () => {},
        invitations: { invitations: ref([]), loadInvitations: async () => {}, changed: ref(0) }, messagesByChat: ref({}), markRead: () => {},
        homes: { list: ref([]), current: ref(null), theme: ref("light") },
        open: { search: () => calls.push("palette"), found: (entry) => calls.push(`found ${entry.key}`) },
        connect: { busy: ref(false), problem: ref(""), fromCard: () => {} },
        stage: { page: ref(null), closePage: () => {}, live: ref(null), minimiseLive: () => {}, draft, focusComposer: () => calls.push("focus"), appShown: () => "" }
      }),
      render: () => null
    });
    return { shell: host.setup, calls, draft };
  }

  it("opens it from the menu's Find anything, closing the menu, and already searching for what show_card asks", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls } = mountShell();
    shell.menuOpen = true;
    shell.amazingAct("search");
    expect([shell.cards.find, shell.menuOpen, calls]).toEqual([{ query: "" }, false, []]);
    shell.closeCard("find");
    shell.openFind("acme");
    expect(shell.cards.find).toEqual({ query: "acme" });
  });

  it("starts the composer with what Ask Mercbot asks, ready for the rest", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls, draft } = mountShell();
    shell.amazingAct({ action: "ask", line: "Find acme" });
    expect([draft.value, calls]).toEqual(["Find acme", ["focus"]]);
  });
});

describe("the Find card", () => {
  const PROPS = { open: true, me: HOME.me, chats: HOME.chats, publicRooms: HOME.publicRooms, bots: HOME.bots, people: HOME.people };

  it("draws the groups found as places, each a button going there", async () => {
    const picked = [];
    const { drawn, text } = await renderedWithPresses(MercbotFindCard, { ...PROPS, query: "Ki", onPick: (entry) => picked.push(entry.key) });
    expect(text).toContain("Find anything");
    expect(text).toContain("Rooms Kitchen Kitchen garden not in it Old kitchen archived People and bots KI Kira Member");
    expect(drawn.filter((each) => each.name === "MercbotSceneThumb").map((each) => each.props.title)).toEqual(["Kitchen", "Kitchen garden", "Old kitchen"]);
    expect(text).not.toContain("Ask Mercbot");
    expect(picked).toEqual([]);
  });

  it("says nothing matches and offers Ask Mercbot, which asks for it in words", async () => {
    const asked = [];
    const { drawn, text } = await renderedWithPresses(MercbotFindCard, { ...PROPS, query: "zebra", onAsk: (line) => asked.push(line) });
    expect(text).toContain("Nothing matches “zebra”.");
    pressOf(drawn, "VChip", "Ask Mercbot")();
    expect(asked).toEqual(["Find zebra"]);
  });

  it("searches files and apps as the palette does, and Enter goes to the first place found", async () => {
    vi.useFakeTimers();
    try {
      server.files = [{ path: "acme.pdf", name: "Acme invoice.pdf", kind: "file", botName: "Penny", chatId: "2", botId: "11" }];
      const picked = [];
      const mounted = bareMount(MercbotFindCard, { ...PROPS, query: "", onPick: (entry) => picked.push(entry.key) });
      host = mounted;
      await vi.runAllTimersAsync();
      expect(mounted.setup.groups.map((group) => group.id)).toEqual(["recent"]);
      mounted.setup.typed = "acme";
      await nextTick();
      expect(mounted.setup.searching).toBe(true);
      await vi.runAllTimersAsync();
      expect([server.searched, titles(mounted.setup.groups)]).toEqual([["acme"], [["files", ["Acme invoice.pdf"]]]]);
      mounted.setup.onKeydown({ key: "Enter", preventDefault: () => {} });
      expect(picked).toEqual(["file-2-11-acme.pdf"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks the server for files alone: routines and messages, which it never shows, aren't searched", async () => {
    vi.useFakeTimers();
    try {
      const mounted = bareMount(MercbotFindCard, { ...PROPS, query: "" });
      host = mounted;
      mounted.setup.typed = "acme";
      await nextTick();
      await vi.runAllTimersAsync();
      expect(server.narrowed).toEqual(["files"]);
    } finally {
      vi.useRealTimers();
    }
  });
});
