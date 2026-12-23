import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The things in a room do what they look like (plan item 29), through the shell's one dispatcher (amazingActs.js), as
// the menu's tiles of the same actions do: the door goes back to Mercbot (another room's door goes there), the remote
// or screen opens the computer, the cabinet the room's files, the clock its recurring tasks, the notice board what's
// pinned, the lamp mutes, the sign opens the Room card, the "+" invites; someone standing there opens their card, a
// message, Stop, Make leader, Take out (a person only after a confirm card), and a file dropped on a bot is offered as
// its knowledge. An empty thing says so in its peek, and every thing is in Mercbot's menu too.
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const stub = vi.hoisted(() => async (name) => {
  const { defineComponent, h } = await import("vue");
  return { __esModule: true, default: defineComponent({ name, inheritAttrs: false, props: { open: Boolean, botId: { type: String, default: "" }, userId: { type: String, default: "" }, offer: { type: Object, default: null } }, setup: () => () => h("div", { "data-stub": name }) }) };
});
vi.mock("../../src/components/mercbot/MercbotBotCard.vue", () => stub("MercbotBotCard"));
vi.mock("../../src/components/mercbot/MercbotPersonCard.vue", () => stub("MercbotPersonCard"));
vi.mock("../../src/components/mercbot/MercbotInvitationCard.vue", () => stub("MercbotInvitationCard"));
vi.mock("../../src/components/mercbot/MercbotKnowledgeOfferCard.vue", () => stub("MercbotKnowledgeOfferCard"));
vi.mock("../../src/components/mercbot/MercbotPinnedCard.vue", () => stub("MercbotPinnedCard"));
const library = vi.hoisted(() => ({ byBot: {} }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { library: async (botId) => { reads.said.push(`pinned ${botId}`); return { items: library.byBot[botId] || [] }; } } }));
// What a room holds, as its things' peeks read it: the room's folder, its recurring tasks; each read noted. A test may
// answer the recurring tasks' read itself (`routinesAnswer`, given the chat's id): a refusal, or one it holds.
const reads = vi.hoisted(() => ({ files: [], routines: [], said: [], routinesAnswer: null }));
vi.mock("../../src/components/mercbot/filesApi.js", async (original) => {
  const real = await original();
  return { ...real, filesApi: { ...real.filesApi, list: async (_botId, folder, chat) => { reads.said.push(`files ${folder} ${chat}`); return { entries: reads.files }; } } };
});
vi.mock("../../src/components/mercbot/chatsApi.js", async (original) => {
  const real = await original();
  // What is pinned in a chat, as the server answers it: its bots' pinned things there alone, each naming its bot.
  const pinned = async (chatId) => (reads.said.push(`pinned ${chatId}`), {
    items: Object.entries(library.byBot).flatMap(([botId, items]) => items
      .filter((item) => item.pinned && String(item.chatId) === String(chatId)).map((item) => ({ ...item, botId })))
  });
  return { ...real, chatsApi: { ...real.chatsApi, pinned, routinesIn: async (chatId) => { reads.said.push(`tasks ${chatId}`); return reads.routinesAnswer ? reads.routinesAnswer(chatId) : { routines: reads.routines }; } } };
});
vi.mock("../../src/components/mercbot/MercbotPeopleCard.vue", () => stub("MercbotPeopleCard"));
vi.mock("../../src/components/mercbot/MercbotHomeFilesCard.vue", () => stub("MercbotHomeFilesCard"));
vi.mock("../../src/components/mercbot/MercbotNotificationsCard.vue", () => stub("MercbotNotificationsCard"));

const { amazingActs } = await import("../../src/components/mercbot/amazingActs.js");
const { placeMenu } = await import("../../src/components/mercbot/amazingMenu.js");
const { PEEK_RECENT_MS, peekOf } = await import("../../src/components/mercbot/tappables.js");
const { useMemberCards } = await import("../../src/components/mercbot/memberCards.js");
const { default: MercbotAmazingCards } = await import("../../src/components/mercbot/MercbotAmazingCards.vue");
const { default: MercbotRoomScene } = await import("../../src/components/mercbot/MercbotRoomScene.vue");
const { bareMount, bareMountChild } = await import("./bareMount.js");
const { reactive } = await import("vue");

const KITCHEN = { id: "9", kind: "public", title: "Kitchen", madeBy: "1", directBotId: null, directPerson: null, people: [], bots: [], muted: false, visiting: false, everyone: false };
const PENNY = { bot: { id: "7", name: "Penny" }, name: "Penny", leader: false, working: false };
const ANNA = { userId: "3", name: "Anna", mine: false };

/** The dispatcher with the shell's parts stood in: what it did, in order, and the cards' state. */
function dispatcher() {
  const did = [];
  const cards = { pinned: false, confirm: null, knowledge: null };
  const run = amazingActs({
    currentChatId: () => "9",
    selectChat: (id) => did.push(`select ${id}`),
    openOwnChat: () => did.push("own chat"),
    openRoomCard: (tab = "people") => did.push(`room card ${tab}`),
    cards,
    show: { menu: () => did.push("menu"), rooms: () => did.push("rooms"), accounts: () => did.push("accounts"), files: (id) => did.push(`files on the stage ${id}`) },
    memberCards: { openBotCard: (id) => did.push(`bot card ${id}`), openPersonCard: (id, name) => did.push(`person card ${id} ${name}`) },
    askLeave: () => did.push("leave"),
    // The home's bots as the Team list has them: Penny the person may change.
    bots: () => [{ id: "7", name: "Penny", canArchive: true }],
    open: {
      computer: ({ chatId, control }) => did.push(`computer ${chatId}${control ? " taken over" : ""}`),
      command: ({ name, args }) => did.push(`${name} ${JSON.stringify(args)}`),
      invite: () => did.push("invite"),
      stop: (chatId) => did.push(`stop ${chatId}`)
    }
  });
  return { run, did, cards };
}
const here = { chat: KITCHEN, title: "Kitchen" };

describe("a room's things, tapped", () => {
  it("each does what it looks like, as the shell's own ways do it", () => {
    const { run, did, cards } = dispatcher();
    for (const [thing, action] of [["door", "own"], ["screen", "watch"], ["remote", "takeover"], ["cabinet", "files"], ["clock", "tasks"], ["lamp", "mute"], ["sign", "thisroom"], ["plus", "invite"]]) {
      run({ thing, action, place: here });
    }
    run({ thing: "board", action: "pinned", place: here });
    expect([did, cards.pinned]).toEqual([[
      "own chat", "computer 9", "computer 9 taken over", "files on the stage 9", "room card tasks", "mute {\"chatId\":\"9\"}", "room card people", "invite"
    ], true]);
  });

  it("goes into the room another room's door leads to", () => {
    const { run, did } = dispatcher();
    run({ thing: "door", action: "goto", place: { ...here, to: { id: "12", title: "Garden" } } });
    expect(did).toEqual(["select 12"]);
  });
});

describe("someone standing in a room, tapped", () => {
  it("opens a bot's or a person's card, and a message with them", () => {
    const { run, did } = dispatcher();
    run({ thing: "figure", action: "card", place: here, member: PENNY });
    run({ thing: "figure", action: "card", place: here, member: ANNA });
    run({ thing: "figure", action: "message", place: here, member: PENNY });
    run({ thing: "figure", action: "message", place: here, member: ANNA });
    expect(did).toEqual(["bot card 7", "person card 3 Anna", "select bot:7", "select person:3"]);
  });

  it("stops a bot's work, makes one leader and takes one out straight away", () => {
    const { run, did } = dispatcher();
    run({ thing: "figure", action: "stop", place: here, member: { ...PENNY, working: true } });
    run({ thing: "figure", action: "leader", place: here, member: PENNY });
    run({ thing: "figure", action: "takeout", place: here, member: PENNY });
    expect(did).toEqual(["stop 9", "makeLeader {\"chatId\":\"9\",\"botId\":\"7\"}", "removeBot {\"chatId\":\"9\",\"botId\":\"7\"}"]);
  });

  it("asks before taking a person out, and offers a file dropped on a bot as its knowledge", () => {
    const { run, did, cards } = dispatcher();
    const file = { name: "prices.pdf" };
    run({ thing: "figure", action: "takeout", place: here, member: ANNA });
    run({ thing: "figure", action: "knowledge", place: here, member: PENNY, files: [file] });
    expect([did, cards.confirm, cards.knowledge]).toEqual([[], {
      title: "Take Anna out of this room?", label: "Take out", command: { name: "removePerson", args: { chatId: "9", userId: "3" } }
    }, { bot: PENNY.bot, files: [file] }]);
  });
});

describe("the cards the things open", () => {
  it("shows the bot's or person's card asked for, and runs a person's Take out once confirmed", async () => {
    const told = [];
    useMemberCards().openBotCard("7");
    const cards = { confirm: { title: "Take Anna out of this room?", label: "Take out", command: { name: "removePerson", args: { chatId: "9", userId: "3" } } } };
    const { drawn } = await renderedWithPresses(MercbotAmazingCards, { cards, close: () => {}, onCommand: (command) => told.push(command) });
    pressOf(drawn, "MercbotConfirmDialog", undefined, "onConfirm")();
    useMemberCards().closeMemberCard();
    const bot = drawn.find((each) => each.name === "MercbotBotCard");
    expect([bot.props.open, bot.props.botId, told]).toEqual([true, "7", [{ name: "removePerson", args: { chatId: "9", userId: "3" } }]]);
  });

  // Someone who left the home but still stands in a room: their card is given the name the room knows them by.
  it("gives a person's card the name the page knows them by", async () => {
    useMemberCards().openPersonCard("3", "Ben");
    const { drawn } = await renderedWithPresses(MercbotAmazingCards, { cards: { confirm: null }, close: () => {}, people: [] });
    useMemberCards().closeMemberCard();
    const person = drawn.find((each) => each.name === "MercbotPersonCard");
    expect([person.props.open, person.props.userId, person.attrs.name]).toEqual([true, "3", "Ben"]);
  });
});

describe("empty things", () => {
  it("say so in their peek", () => {
    const empty = { ...here, counts: { pinned: 0, tasks: 0, files: 0 } };
    expect(["board", "clock", "cabinet"].map((kind) => peekOf(kind, empty, {}).line)).toEqual([
      "Nothing pinned yet: ask a bot to pin a page here.",
      "Nothing runs here on its own yet: ask a bot to do something every day or week.",
      "No files here yet: drop one in the chat, or ask a bot to make one."
    ]);
  });

  it("say what they hold otherwise", () => {
    const full = { ...here, counts: { pinned: 2, tasks: 1, files: 5 } };
    expect(["board", "clock", "cabinet"].map((kind) => peekOf(kind, full, {}).line)).toEqual([
      "Pages and files pinned in this room.", "What runs here on its own, and when.", "This room's files."
    ]);
  });
});

describe("what a room's things hold", () => {
  const settled = nextTurn;
  afterEach(() => {
    reads.routinesAnswer = null;
    vi.useRealTimers();
  });
  const lines = (place) => ["cabinet", "clock", "board"].map((kind) => peekOf(kind, place, {}).line);

  it("is read the first time each thing peeks, once, and an empty one says so", async () => {
    reads.said.length = 0;
    reads.files = [];
    reads.routines = [{ id: "r1" }];
    library.byBot = { 7: [{ kind: "page", name: "Menu plan", chatId: "9", pinned: true }, { kind: "page", name: "Garden plan", chatId: "12", pinned: true }] };
    const { setup, unmount } = bareMount(MercbotRoomScene, { chat: { ...KITCHEN, bots: [{ botId: "7", name: "Penny" }] }, me: "1", title: "Kitchen" });
    await settled();
    const unread = [reads.said.length, lines(setup.place)];
    for (const kind of ["cabinet", "clock", "board", "cabinet", "board"]) {
      setup.host.tap(`${kind}:`);
      await settled();
      setup.host.close();
    }
    expect([unread, reads.said, setup.place.counts, lines(setup.place)]).toEqual([
      [0, ["This room's files.", "What runs here on its own, and when.", "Pages and files pinned in this room."]],
      ["files /files/chat 9", "tasks 9", "pinned 9"],
      { files: 0, tasks: 1, pinned: 1 },
      ["No files here yet: drop one in the chat, or ask a bot to make one.", "What runs here on its own, and when.", "Pages and files pinned in this room."]
    ]);
    unmount();
  });

  it("is read again in another room, never the last room's", async () => {
    reads.said.length = 0;
    reads.routines = [];
    const shown = reactive({ chat: KITCHEN });
    const { state, unmount } = bareMountChild(MercbotRoomScene, () => ({ chat: shown.chat, me: "1", title: shown.chat.title }));
    state().host.tap("clock:");
    await settled();
    const kitchen = { ...state().place.counts };
    shown.chat = { ...KITCHEN, id: "12", title: "Garden" };
    await settled();
    const moved = { ...state().place.counts };
    state().host.tap("clock:");
    await settled();
    expect([kitchen, moved, state().place.counts, reads.said]).toEqual([{ tasks: 0 }, {}, { tasks: 0 }, ["tasks 9", "tasks 12"]]);
    unmount();
  });

  it("is read again at the next peek when its read failed, the peek meanwhile saying what the thing is for", async () => {
    reads.said.length = 0;
    reads.routines = [];
    let answers = 0;
    reads.routinesAnswer = () => {
      answers += 1;
      return answers === 1 ? Promise.reject(Object.assign(new Error("Request failed with status 503."), { status: 503 })) : { routines: [] };
    };
    // A tap soon after a peek acts (tappables.js PEEK_RECENT_MS): the clock is moved past that, so the second tap peeks.
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 });
    const { setup, unmount } = bareMount(MercbotRoomScene, { chat: KITCHEN, me: "1", title: "Kitchen" });
    const peeks = [];
    for (let tap = 0; tap < 2; tap += 1) {
      vi.setSystemTime(1_000_000 + tap * PEEK_RECENT_MS);
      setup.host.tap("clock:");
      await settled();
      peeks.push([{ ...setup.place.counts }, peekOf("clock", setup.place, {}).line]);
      setup.host.close();
      await settled();
    }
    expect([reads.said, peeks]).toEqual([
      ["tasks 9", "tasks 9"],
      [[{}, "What runs here on its own, and when."], [{ tasks: 0 }, "Nothing runs here on its own yet: ask a bot to do something every day or week."]]
    ]);
    unmount();
  });

  it("drops the last room's count when it answers after another room is drawn", async () => {
    reads.said.length = 0;
    let letKitchenAnswer = () => {};
    reads.routinesAnswer = (chatId) => (chatId === "9"
      ? new Promise((resolve) => { letKitchenAnswer = () => resolve({ routines: [{ id: "r1" }, { id: "r2" }, { id: "r3" }] }); })
      : { routines: [] });
    const shown = reactive({ chat: KITCHEN });
    const { state, unmount } = bareMountChild(MercbotRoomScene, () => ({ chat: shown.chat, me: "1", title: shown.chat.title }));
    state().host.tap("clock:");
    await settled();
    shown.chat = { ...KITCHEN, id: "12", title: "Garden" };
    await settled();
    letKitchenAnswer();
    await settled();
    const late = { ...state().place.counts };
    state().host.tap("clock:");
    await settled();
    expect([late, state().place.counts, reads.said]).toEqual([{}, { tasks: 0 }, ["tasks 9", "tasks 12"]]);
    unmount();
  });
});

describe("Mercbot standing in a room", () => {
  it("opens his menu at the first tap, as everywhere", async () => {
    const acted = [];
    const { drawn } = await renderedWithPresses(MercbotRoomScene, {
      chat: KITCHEN, me: "1", title: "Kitchen", guide: { id: "1", name: "Mercbot", shape: "mercbot", color: "#FD690F" }, onAct: (event) => acted.push(event)
    });
    drawn.find((each) => each.name === "MercbotTappable" && each.props.kind === "mercbot").setup.tap();
    expect(acted.map((event) => [Object.keys(event).sort(), event.thing, event.action, event.place.chat.id, "member" in event.place]))
      .toEqual([[["action", "place", "thing"], "mercbot", "menu", "9", false]]);
  });
});

describe("Mercbot's menu in a room", () => {
  it("holds every thing the room draws, as its tile or under Everything else…", () => {
    const menu = placeMenu({ place: "room", chat: KITCHEN, title: "Kitchen", rights: { addPeople: true, addBots: true }, canLeave: true });
    expect([...menu.tiles, ...menu.more].filter((tile) => tile.thing).map((tile) => `${tile.thing}:${tile.id}`)).toEqual([
      "door:own", "plus:invite", "sign:thisroom", "cabinet:files", "screen:watch", "clock:tasks", "board:pinned", "lamp:mute"
    ]);
  });
});

describe("the things' tiles in Mercbot's menu", () => {
  it("draw the cabinet, the computer, the clock and the notice board", async () => {
    const { rendered } = await import("./ssrRendered.js");
    const { default: MercbotMenuArt } = await import("../../src/components/mercbot/MercbotMenuArt.vue");
    const drawn = [];
    for (const kind of ["files", "watch", "tasks", "pinned"]) {
      const { html } = await rendered(MercbotMenuArt, { kind });
      drawn.push([kind, (html.match(/<(rect|circle|path|ellipse)\b/gu) || []).length]);
    }
    // Each drawing's shapes, as MercbotMenuArt.vue draws them.
    expect(drawn).toEqual([["files", 4], ["watch", 5], ["tasks", 4], ["pinned", 7]]);
  });
});

describe("the notice board's card", () => {
  it("lists what the room's bots pinned there, a page with Open, and nothing pinned elsewhere", async () => {
    const { default: MercbotPinnedCard } = await vi.importActual("../../src/components/mercbot/MercbotPinnedCard.vue");
    library.byBot = {
      7: [
        { kind: "page", name: "Menu plan", path: "/files/chat/9/menu.html", chatId: "9", pinned: true },
        { kind: "page", name: "Old draft", path: "/files/chat/9/old.html", chatId: "9", pinned: false },
        { kind: "page", name: "Garden plan", path: "/files/chat/12/garden.html", chatId: "12", pinned: true }
      ]
    };
    const told = [];
    const { drawn, text } = await renderedWithPresses(MercbotPinnedCard, { open: true, chat: { ...KITCHEN, bots: [{ botId: "7" }] }, "onOpen-page": (page) => told.push(page) }, {
      drive: async (setup) => { await setup.load(); }
    });
    pressOf(drawn, "VBtn", "Open Menu plan")();
    expect([text.includes("Menu plan Page Open"), text.includes("Old draft"), text.includes("Garden plan"), told]).toEqual([
      true, false, false, [{ path: "/files/chat/9/menu.html", botId: "7", chatId: "9" }]
    ]);
  });

  it("says how to pin something when nothing is", async () => {
    const { default: MercbotPinnedCard } = await vi.importActual("../../src/components/mercbot/MercbotPinnedCard.vue");
    library.byBot = {};
    const { text } = await renderedWithPresses(MercbotPinnedCard, { open: true, chat: { ...KITCHEN, bots: [{ botId: "7" }] } }, {
      drive: async (setup) => { await setup.load(); }
    });
    expect(text).toContain("Nothing pinned yet: ask a bot to pin a page here.");
  });
});
