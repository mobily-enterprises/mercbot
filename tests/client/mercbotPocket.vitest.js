import { computed, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// Mercbot's pocket (plan item 16; decided: one menu, opened by tapping Mercbot): the menu holds the person's homes as
// houses (the one they're in lit, invitations as envelopes), quick switches (dark mode, notifications, Classic, which
// leaves the place's tiles), what's waiting (the shell's one waiting model, useWaitingMarks.js), and People, You, Help,
// Install on phone, Home files, what a copy adds (extensions.js `amazingPocket`) and its Sign out (`accountMenu`'s foot).
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", inheritAttrs: false, setup: (_props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const install = vi.hoisted(() => ({ can: false, asked: 0 }));
vi.mock("../../src/components/mercbot/appInstall.js", async () => {
  const { computed: vueComputed } = await import("vue");
  return { useAppInstall: () => ({ canInstall: vueComputed(() => install.can), install: async () => { install.asked += 1; } }) };
});
const added = vi.hoisted(() => ({ signedOut: 0, asked: 0 }));
vi.mock("../../src/components/mercbot/extensions.js", () => ({
  default: {
    accountMenu: [
      { title: "Sign out", icon: "$logout", place: "foot", run: () => { added.signedOut += 1; } },
      { title: "Console", icon: "$admin", place: "menu", run: () => {} }
    ],
    amazingPocket: [
      { title: "Coin jar", icon: "$speed", component: { name: "CoinJar", render: () => null } },
      { title: "Hidden one", icon: "$speed", component: { render: () => null }, visible: async () => { added.asked += 1; return false; } }
    ]
  }
}));
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({ chatsApi: { direct: () => new Promise(() => {}) } }));
const stub = vi.hoisted(() => async (name) => {
  const { defineComponent, h } = await import("vue");
  return { __esModule: true, default: defineComponent({ name, inheritAttrs: false, props: { open: Boolean, modelValue: Boolean }, setup: () => () => h("div", { "data-stub": name }) }) };
});
for (const name of ["MercbotBotCard", "MercbotPersonCard", "MercbotInvitationCard", "MercbotKnowledgeOfferCard", "MercbotPinnedCard", "MercbotHomeFilesCard", "MercbotNotificationsCard"]) {
  vi.doMock(`../../src/components/mercbot/${name}.vue`, () => stub(name));
}

const { placeMenu } = await import("../../src/components/mercbot/amazingMenu.js");
const { default: MercbotPocket } = await import("../../src/components/mercbot/MercbotPocket.vue");
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const { useAmazingShell } = await import("../../src/components/mercbot/useAmazingShell.js");
const { amazingActs } = await import("../../src/components/mercbot/amazingActs.js");

const POCKET = {
  homeName: "Rossi family",
  homes: [{ id: "1", slug: "rossi", name: "Rossi family" }, { id: "2", slug: "bakery", name: "Bakery" }],
  current: "rossi",
  invitations: [{ id: "5", token: "t5", slug: "toms-home", name: "Tom's home", role: "member" }],
  dark: false,
  waiting: [{ chatId: "4", title: "Kitchen", line: "Anna, in Kitchen: can you check the dates?" }]
};

afterEach(() => {
  shellPreferences.mode = "classic";
});

describe("the place's tiles once the pocket is in the menu", () => {
  it("leave Classic and Invitations to the pocket", () => {
    const own = placeMenu({ place: "own", invitations: 2 });
    expect([...own.tiles, ...own.more].map((tile) => tile.id)).toEqual(["rooms", "room", "connect", "settings", "find", "search"]);
  });
});

describe("Mercbot's pocket", () => {
  async function pocket(part, props = {}) {
    const picked = [];
    const shown = await renderedWithPresses(MercbotPocket, { part, pocket: POCKET, ...props, onAct: (what) => picked.push(what) }, {
      drive: async (setup) => { await setup.askVisible?.(); }
    });
    return { ...shown, picked };
  }

  it("shows the homes as houses, the one the person is in lit, and an invitation as an envelope", async () => {
    const { html, text } = await pocket("top");
    const houses = [...html.matchAll(/<button[^>]*mb-pocket__house[^>]*aria-label="([^"]*)"/gu)].map((match) => match[1]);
    expect([houses, html.includes("aria-current=\"true\""), text.includes("R Rossi family B Bakery")]).toEqual([
      ["Rossi family, the home you're in", "Go to Bakery", "Invitation from Tom's home"], true, true
    ]);
  });

  it("goes to a home, opens the invitations and switches dark mode, notifications and Classic", async () => {
    const { setup, html } = await pocket("top");
    const switches = [...html.matchAll(/role="menuitemcheckbox"[^>]*aria-checked="(true|false)"[^>]*>.*?mb-pocket__switch-name">([^<]*)</gsu)].map((match) => `${match[2]}: ${match[1]}`);
    expect([setup.houses.map((house) => house.picked), setup.switches.map((entry) => entry.picked), switches]).toEqual([
      [{ action: "home", slug: "rossi" }, { action: "home", slug: "bakery" }, "invitations"],
      ["dark", "notifications", "classic"],
      ["Dark mode: false", "Classic: false"]
    ]);
  });

  it("lists what's waiting, each going there", async () => {
    const { text, setup } = await pocket("top");
    expect([text.includes("Waiting for you Kitchen Anna, in Kitchen: can you check the dates?"), setup.waitingPicks]).toEqual([
      true, [{ action: "waiting", chatId: "4" }]
    ]);
  });

  it("ends with People, You, Help, Find anything, Home files, what the copy adds for this person, and its Sign out", async () => {
    const { html } = await pocket("foot");
    const names = [...html.matchAll(/mb-pocket__name">([^<]*)</gu)].map((match) => match[1]);
    expect(names).toEqual(["People", "You", "Help", "Find anything", "Home files", "Coin jar", "Sign out"]);
  });

  it("signs out through the copy's own Sign out", async () => {
    const { setup } = await pocket("foot");
    setup.tiles.find((tile) => tile.title === "Sign out").run();
    expect(added.signedOut).toBe(1);
  });

  it("offers Install on phone where the browser can install Mercbot", async () => {
    install.can = true;
    const { html } = await pocket("foot");
    install.can = false;
    expect([...html.matchAll(/mb-pocket__name">([^<]*)</gu)].map((match) => match[1])).toContain("Install on phone");
  });
});

describe("a copy's own pocket items", () => {
  it("are asked whether they show once as the menu opens, by the foot that draws them, never by the top too", async () => {
    added.asked = 0;
    const top = bareMount(MercbotPocket, { part: "top", pocket: POCKET });
    const foot = bareMount(MercbotPocket, { part: "foot", pocket: POCKET });
    await new Promise((resolve) => setTimeout(resolve, 0));
    top.unmount();
    foot.unmount();
    expect(added.asked).toBe(1);
  });
});

describe("what the pocket picks", () => {
  it("goes to a home, a room waiting, and opens People, You, Help, Notifications, Home files and the copy's own card", () => {
    const did = [];
    const cards = {};
    const run = amazingActs({
      currentChatId: () => "1", selectChat: (id) => did.push(`select ${id}`), openOwnChat: () => {}, openRoomCard: () => {}, cards,
      show: {}, memberCards: {}, askLeave: () => {},
      open: { home: (slug) => did.push(`home ${slug}`), theme: () => did.push("theme"), account: () => did.push("account"), help: () => did.push("help") }
    });
    const jar = { title: "Coin jar" };
    for (const picked of [{ action: "home", slug: "bakery" }, { action: "waiting", chatId: "4" }, "dark", "you", "help", "people", "notifications", "homefiles", { action: "extra", entry: jar }]) run(picked);
    expect([did, cards]).toEqual([["home bakery", "select 4", "theme", "account", "help"], { people: true, notifications: true, homeFiles: true, extra: jar }]);
  });
});

describe("the shell's pocket", () => {
  it("knows the homes, the invitations, dark mode and the rooms waiting, from the one waiting model", () => {
    shellPreferences.mode = "amazing";
    const MERCBOT = { id: "5", name: "Mercbot", isMain: true };
    const KITCHEN = { id: "4", title: "Kitchen", kind: "public", directBotId: null, directPerson: null, bots: [], people: [], place: {}, mentioned: true, unread: true, lastActivityAt: "2026-12-21T10:00:00.000Z" };
    const OWN = { id: "1", directBotId: "5", directPerson: null, bots: [] };
    const host = bareMount({
      setup: () => useAmazingShell({
        team: { bots: ref([MERCBOT]), people: ref([]), botById: () => MERCBOT },
        chats: ref([OWN, KITCHEN]), publicRooms: ref([]), me: computed(() => "7"), manages: ref(false), archived: { load: async () => {} },
        currentChat: computed(() => OWN), currentChatId: () => "1", addressedChatId: ref("1"), moodByChat: ref({}), work: { speakersByChat: ref({}), stepsByChat: ref({}), workByChat: ref({}), worksFor: () => false }, chatPanel: ref({}),
        keepDirectChat: () => {}, selectChat: () => {}, reportFailure: () => {},
        invitations: { invitations: ref(POCKET.invitations), loadInvitations: async () => {}, changed: ref(0) }, messagesByChat: ref({}), markRead: () => {},
        homes: { list: ref(POCKET.homes), current: ref(POCKET.homes[0]), theme: ref("dark") },
        open: {}, connect: { busy: ref(false), problem: ref(""), fromCard: () => {} },
        stage: { page: ref(null), closePage: () => {}, live: ref(null), minimiseLive: () => {}, draft: ref(""), focusComposer: () => {}, appShown: () => "" }
      }),
      render: () => null
    });
    const { pocket, waiting } = host.setup;
    host.unmount();
    expect([pocket.homes.length, pocket.current, pocket.invitations.length, pocket.dark, pocket.homeName, pocket.waiting.map((room) => room.title), waiting.rooms.value.length]).toEqual([
      2, "rossi", 1, true, "Rossi family", ["Kitchen"], 1
    ]);
  });
});

describe("Mercbot's name in his chat", () => {
  it("has the home's name under it", async () => {
    vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {}, matchMedia: () => ({ matches: false }) });
    vi.stubGlobal("document", { hidden: true, querySelector: () => null });
    const { renderedWithPresses: render } = await import("./ssrPresses.js");
    const { default: MercbotAmazingHeader } = await import("../../src/components/mercbot/MercbotAmazingHeader.vue");
    const { text } = await render(MercbotAmazingHeader, { bot: { id: "1", name: "Mercbot" }, pocket: POCKET });
    vi.unstubAllGlobals();
    expect(text).toContain("Mercbot Rossi family");
  });
});

describe("Mercbot's name to a screen reader", () => {
  it("says his menu holds the person, their homes and what they can do here", async () => {
    const { tappableName } = await import("../../src/components/mercbot/tappables.js");
    expect(tappableName("mercbot", { guideName: "Mercbot" })).toBe("Mercbot: you, your homes and what you can do here");
  });
});

describe("the pocket's cards", () => {
  it("show the home's people, each with Card and Message, Notifications, and the copy's own card", async () => {
    const { default: MercbotAmazingCards } = await import("../../src/components/mercbot/MercbotAmazingCards.vue");
    const jar = { name: "CoinJar", props: { modelValue: Boolean }, render: () => null };
    const told = [];
    const { drawn, text } = await renderedWithPresses(MercbotAmazingCards, {
      cards: { people: true, notifications: true, extra: { title: "Coin jar", component: jar } }, close: (name) => told.push(`close ${name}`),
      me: "1", homeName: "Rossi family", people: [{ id: "1", name: "Ana", roleLabel: "Owner" }, { id: "3", name: "Tom", roleLabel: "Member" }],
      "onOpen-chat": (chatId) => told.push(`open ${chatId}`)
    });
    pressOf(drawn, "VBtn", "Message Tom")();
    expect([
      text.includes("People in Rossi family AN Ana (you) Owner TO Tom Member Card Message"),
      drawn.find((each) => each.name === "MercbotNotificationsCard").props.modelValue,
      drawn.find((each) => each.name === "CoinJar").props.modelValue,
      told
    ]).toEqual([true, true, true, ["close people", "open person:3"]]);
  });
});
