import { computed, nextTick, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// Amazing mode's part of the shell (useAmazingShell.js), mounted in a host with the shell's parts stood in: its one menu
// follows the place open, each tile does what Classic's own button does, and Classic gets none of it.
const readMany = [];
vi.mock("../../src/components/mercbot/chatsApi.js", () => ({
  chatsApi: { direct: () => new Promise(() => {}), markReadMany: async (chatIds) => { readMany.push(chatIds); return { ok: true }; } }
}));
const { shellPreferences } = await import("../../src/components/mercbot/shellPreferences.js");
const { useAmazingShell } = await import("../../src/components/mercbot/useAmazingShell.js");

const MERCBOT = { id: "5", name: "Mercbot", isMain: true };
const OWN = { id: "1", directBotId: "5", directPerson: null, bots: [] };
const KITCHEN = { id: "2", title: "Kitchen", directBotId: null, directPerson: null, bots: [] };
let host;

function mountShell(chat, shown = {}) {
  const calls = [];
  // The shell's page, live view and composer, for the stage: `shown.page` an open page, `shown.live` the full live view.
  const page = ref(shown.page || null);
  const live = ref(shown.live || null);
  const draft = ref("");
  const app = ref("");
  const chatId = ref(chat.id);
  const options = {
    team: { bots: ref([MERCBOT]), people: ref([]), botById: () => MERCBOT },
    chats: shown.chats || ref([OWN, KITCHEN]), publicRooms: ref([]), me: computed(() => "7"), manages: ref(false),
    archived: { load: async () => {} },
    currentChat: computed(() => chat), currentChatId: () => chat.id, addressedChatId: ref(chat.id),
    moodByChat: ref({}), work: { speakersByChat: ref({}), stepsByChat: ref({}), workByChat: ref({}), worksFor: () => false }, chatPanel: ref({ inviteLabel: "Invite", canLeave: true, askLeave: () => calls.push("leave") }),
    keepDirectChat: () => {}, selectChat: (id) => calls.push(`select ${id}`), reportFailure: () => {},
    send: (payload) => calls.push(`send ${payload.text}`),
    invitations: { invitations: ref([]), loadInvitations: async () => {}, changed: ref(0) }, messagesByChat: ref({}), markRead: () => {},
    homes: { list: ref([]), current: ref(null), theme: ref("light") },
    open: {
      newChat: () => calls.push("new room"), invite: () => calls.push("invite"), settings: () => calls.push("settings"),
      find: () => calls.push("find"), search: () => calls.push("search"), command: ({ name, args }) => calls.push(`${name} ${args.chatId}`)
    },
    connect: { busy: ref(false), problem: ref(""), fromCard: () => {} },
    stage: {
      page, closePage: () => { calls.push("close page"); page.value = null; }, live, minimiseLive: () => { calls.push("minimise"); live.value = null; },
      draft, focusComposer: () => calls.push("focus"), appShown: () => app.value
    }
  };
  options.currentChatId = () => chatId.value;
  host = bareMount({ setup: () => useAmazingShell(options), render: () => null });
  return { shell: host.setup, calls, page, live, draft, app, chatId };
}

afterEach(() => {
  host?.unmount();
  shellPreferences.mode = "classic";
});

describe("amazing mode's part of the shell", () => {
  it("offers the own chat's tiles there, and a room's tiles in a room", () => {
    shellPreferences.mode = "amazing";
    expect(mountShell(OWN).shell.amazingMenu.tiles.map((tile) => tile.id)).toEqual(["rooms", "room", "connect", "settings", "find", "search"]);
    host.unmount();
    const { shell } = mountShell(KITCHEN);
    expect(shell.amazingMenu.tiles.map((tile) => tile.id)).toEqual(["own", "invite", "thisroom", "files", "watch", "leave"]);
    expect(shell.amazingRoom).toEqual(KITCHEN);
  });

  it("does what each tile names", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls } = mountShell(KITCHEN);
    for (const id of ["room", "invite", "leave", "connect", "settings", "rooms", "thisroom"]) shell.amazingAct(id);
    // Connect an account opens Your accounts' card, sending no words as the person (G-9).
    expect(calls).toEqual(["new room", "invite", "leave", "settings"]);
    expect([shell.roomsOpen, shell.roomCardOpen, shell.accountsOpen]).toEqual([true, true, true]);
    shell.amazingAct("classic");
    expect(shellPreferences.mode).toBe("classic");
  });

  it("gives Classic no menu, room or den", () => {
    const { shell } = mountShell(KITCHEN);
    expect([shell.amazing, shell.amazingMenu, shell.amazingRoom, shell.amazingDen]).toEqual([false, { tiles: [], more: [] }, null, null]);
  });

  it("runs what a drawn thing did as the menu's tile of the same action", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls } = mountShell(KITCHEN);
    shell.amazingAct({ thing: "lamp", action: "mute", place: { chat: KITCHEN } });
    shell.amazingAct("unmute");
    shell.amazingAct({ thing: "mercbot", action: "menu", place: {} });
    const opened = shell.menuOpen;
    shell.amazingAct("find");
    shell.amazingAct("search");
    shell.amazingAct("invitations");
    shell.amazingAct({ thing: "bubble", action: "open", place: {} });
    // Find anything opens the Find card (plan item 39), no longer the search palette.
    expect([calls, opened, shell.menuOpen, shell.cards.invitations, shell.cards.find]).toEqual([["mute 2", "unmute 2", "find"], true, false, true, { query: "" }]);
  });
});

describe("the stage in the shell (plan item 22)", () => {
  const BOX = { left: 8, top: 8, width: 88, height: 88 };

  it("puts BotApp Center on the stage in amazing mode, growing from where it was tapped, and away again", () => {
    shellPreferences.mode = "amazing";
    const { shell } = mountShell(OWN);
    const put = shell.putOnStage({ kind: "apps" }, BOX);
    const open = { ...shell.stage };
    shell.putStageAway();
    expect([put, open, shell.stage.open, shell.stage.screen]).toEqual([
      true, { open: true, screen: { kind: "apps" }, from: BOX, entry: true }, false, { kind: "apps" }
    ]);
  });

  it("opens a room's files on the stage from its cabinet and the menu's Files, at the room's folder", () => {
    shellPreferences.mode = "amazing";
    const { shell } = mountShell(KITCHEN);
    shell.amazingAct({ thing: "cabinet", action: "files", place: { chat: KITCHEN } });
    expect([shell.stage.open, shell.stage.screen, shell.roomCardOpen]).toEqual([true, { kind: "files", key: "files:2", props: { chat: KITCHEN } }, false]);
  });

  it("has an open page on it, taking no history entry of its own, and putting it away closes the page", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls } = mountShell(KITCHEN, { page: { title: "Menu plan" } });
    const open = { ...shell.stage };
    shell.putStageAway();
    expect([open.open, open.screen, open.entry, calls, shell.stage.open]).toEqual([true, { kind: "page", title: "Menu plan" }, false, ["close page"], false]);
  });

  it("has the full live view on it, and putting it away shrinks the view", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls } = mountShell(KITCHEN, { live: { chatId: "2" } });
    const open = { ...shell.stage };
    shell.putStageAway();
    expect([open.open, open.screen, calls, shell.stage.open]).toEqual([true, { kind: "live" }, ["minimise"], false]);
  });

  it("asks Mercbot about what's on it in the composer, the stage put away", () => {
    shellPreferences.mode = "amazing";
    const { shell, calls, draft } = mountShell(OWN);
    shell.putOnStage({ kind: "apps" });
    shell.askAboutStage({ screen: "apps", title: "", line: "About BotApp Center: " });
    expect([draft.value, calls, shell.stage.open]).toEqual(["About BotApp Center: ", ["focus"], false]);
  });

  it("is put away as another chat opens, or an app is put on show", async () => {
    shellPreferences.mode = "amazing";
    const { shell, chatId, app } = mountShell(OWN);
    shell.putOnStage({ kind: "apps" });
    chatId.value = "2";
    await nextTick();
    const afterChat = shell.stage.open;
    shell.putOnStage({ kind: "apps" });
    app.value = "shop";
    await nextTick();
    expect([afterChat, shell.stage.open]).toEqual([false, false]);
  });

  it("is never out in Classic: the page and the live view stay as they were, and nothing goes on it", () => {
    const { shell } = mountShell(KITCHEN, { page: { title: "Menu plan" }, live: { chatId: "2" } });
    expect([shell.putOnStage({ kind: "apps" }), shell.stage.open]).toEqual([false, false]);
  });
});

describe("Mark all seen", () => {
  it("reads every waiting room in one request and clears their unread marks on the page at once, not only on the server's news", () => {
    shellPreferences.mode = "amazing";
    readMany.length = 0;
    const place = { unread: true, mentioned: false };
    const chats = ref([OWN, { ...KITCHEN, place, unread: true, mentioned: true }, { id: "3", title: "Garden", directBotId: null, directPerson: null, bots: [], place, unread: true }]);
    const { shell } = mountShell(OWN, { chats });
    shell.waiting.allSeen();
    expect(readMany.map((ids) => [...ids].sort())).toEqual([["2", "3"]]);
    expect(chats.value.map((chat) => [chat.id, Boolean(chat.unread), Boolean(chat.mentioned)])).toEqual([["1", false, false], ["2", false, false], ["3", false, false]]);
  });
});
