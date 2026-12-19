import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The shell (MercbotShell.vue) opening a chat for the person: Edit on a routine (from Settings → Recurring tasks or a
// bot's card) opens the routine's chat and puts the request naming it in that chat's message box, with the focus; and a
// chat opened with unread messages has the "new" divider after where the person had read up to, for this visit, and is
// marked seen, while a chat with none has no divider and marks nothing; and choosing the row of a public room the person
// just left while it's on screen joins it again. The shell is mounted whole, its children stood
// in; the router moves the address the test reads, and every request waits unless it's the home's lists, noted by URL.
const world = vi.hoisted(() => ({ asked: [], focused: [], route: null }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({
    request: async (url) => {
      const address = String(url);
      world.asked.push(address);
      if (address.endsWith("/api/w/rossi/bots")) return { bots: [CHEF] };
      if (address.startsWith("/api/w/rossi/members?")) return { data: { attributes: { members: [{ userId: 7, displayName: "Ada Rossi", roleSid: "owner" }] } } };
      return new Promise(() => {});
    }
  })
}));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { ref } = await import("vue");
  return { useWebPlacementContext: () => ({ context: ref({ user: { id: 7, displayName: "Ada Rossi" } }) }) };
});
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ username: "ada" }) }));
vi.mock("vue-router", () => {
  const go = async (to) => { world.route.query = to.query; };
  return { useRoute: () => world.route, useRouter: () => ({ replace: go, push: go }) };
});
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/mercbot/useChatEvents.js", () => ({ useChatEvents: () => ({ computerNews: { value: null } }) }));
vi.mock("../../src/components/mercbot/useShellKeys.js", () => ({
  useShellKeys: () => ({ positionHints: { value: false }, switchHighlightId: { value: "" } })
}));
vi.mock("../../src/components/mercbot/useShellTheme.js", () => ({ useShellTheme: () => ({ themePreference: { value: "system" }, setTheme: () => {} }) }));
vi.mock("../../src/components/mercbot/builderBot.js", () => ({ loadBuilderBot: async () => {} }));
const { stub } = vi.hoisted(() => ({ stub: () => ({ default: { render: () => null } }) }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", stub);
vi.mock("../../src/components/mercbot/MercbotDetailsPanel.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppDock.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppSwitcher.vue", stub);
vi.mock("../../src/components/mercbot/MercbotDrawer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppsModal.vue", stub);
vi.mock("../../src/components/mercbot/MercbotLiveView.vue", stub);
vi.mock("../../src/components/mercbot/MercbotFileViewer.vue", stub);
vi.mock("../../src/components/apps/MercbotViewViewer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotConnectExplainer.vue", stub);
vi.mock("../../src/components/mercbot/MercbotNewBotDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotNewChat.vue", stub);
vi.mock("../../src/components/mercbot/MercbotInviteDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSearchPalette.vue", stub);
vi.mock("../../src/components/mercbot/MercbotShortcutsDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAboutDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotAppDevice.vue", stub);
vi.mock("../../src/components/mercbot/MercbotInstallSection.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSettingsDialog.vue", stub);
vi.mock("../../src/components/mercbot/MercbotSidebar.vue", stub);
vi.mock("../../src/components/mercbot/MercbotIconButton.vue", stub);
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { useOpenApps } = await import("../../src/components/apps/useOpenApps.js");
const { default: MercbotShell } = await import("../../src/components/mercbot/MercbotShell.vue");

const CHEF = { id: "7", name: "Chef", color: "#E65100", shape: "cloud", isMain: true, archivedAt: null, createdAt: "2026-11-01T10:00:00.000Z" };
/** Ada's room `id`, read up to `readUpTo`, with unread messages or not. */
const room = (id, title, { unread = false, readUpTo = null } = {}) => ({
  id, kind: "public", title, everyone: true, directBotId: null, directPerson: null, archivedAt: null,
  lastActivityAt: "2026-12-01T10:00:00.000Z", people: [{ userId: "7", name: "Ada Rossi" }],
  bots: [{ chatBotId: "1", botId: "7", name: "Chef", color: "#E65100", shape: "cloud", archived: false, waitingTask: null }],
  place: { readUpTo, unread, pinPosition: null, sectionId: null, hidden: false, muted: false }, latest: null
});
const KITCHEN = room("4", "Kitchen");
let shell = null;

beforeEach(() => {
  world.asked = [];
  world.focused = [];
  world.route = reactive({ params: { workspaceSlug: "rossi" }, query: {} });
  const memory = new Map();
  vi.stubGlobal("window", {
    localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) },
    addEventListener: () => {},
    removeEventListener: () => {}
  });
  vi.stubGlobal("navigator", { onLine: true });
  setCurrentHome("rossi");
});
afterEach(() => {
  shell?.unmount();
  shell = null;
});

/** The shell with `chats`, at the chat `chatId`, once it shows it. */
async function shellAt(chats, chatId) {
  world.route.query = { chat: chatId };
  shell = bareMount(MercbotShell, { initialChats: chats });
  await vi.waitFor(() => expect(shell.setup.currentChat?.id).toBe(chatId));
  // The chat panel the shell holds (its template ref, which a bare mount doesn't draw): its message box takes the focus
  // (MercbotChatPanel's focusComposer), noted with the chat open then.
  shell.setup.chatPanel = { focusComposer: () => world.focused.push(world.route.query.chat) };
  return shell.setup;
}

/** The requests the shell sent marking a chat read, by chat. */
const markedRead = () => world.asked.map((url) => /\/chats\/(\d+)\/read$/u.exec(url)?.[1]).filter(Boolean);

describe("Edit on a routine, in the shell", () => {
  it("opens the routine's chat when another is open, its message box holding the request naming it, with the focus", async () => {
    const setup = await shellAt([KITCHEN, room("9", "News")], "4");
    await setup.editRoutine({ id: "3", name: "Morning news", chatId: "9" });
    expect([world.route.query.chat, setup.currentChat.id]).toEqual(["9", "9"]);
    expect([setup.drafts["9"], setup.drafts["4"] ?? ""]).toEqual(["Edit your routine \"Morning news\": ", ""]);
    expect(world.focused).toEqual(["9"]);
  });

  it("in the routine's own chat, stays there and puts the request in its message box, with the focus", async () => {
    const setup = await shellAt([KITCHEN], "4");
    await setup.editRoutine({ id: "3", name: "Morning news", chatId: "4" });
    expect([world.route.query.chat, setup.drafts["4"], world.focused]).toEqual(["4", "Edit your routine \"Morning news\": ", ["4"]]);
  });
});

describe("a chat opened with unread messages", () => {
  it("has the new divider after where the person had read up to, and is marked seen once", async () => {
    const setup = await shellAt([room("9", "News", { unread: true, readUpTo: "40" })], "9");
    expect([setup.unreadAfterByChat["9"], markedRead()]).toEqual(["40", ["9"]]);
  });

  it("read from its start has the new divider above its first message", async () => {
    const setup = await shellAt([room("9", "News", { unread: true })], "9");
    expect([setup.unreadAfterByChat["9"], markedRead()]).toEqual(["0", ["9"]]);
  });
});

describe("a chat opened with nothing unread", () => {
  it("has no new divider and marks nothing read", async () => {
    const setup = await shellAt([KITCHEN], "4");
    expect([setup.unreadAfterByChat["4"], markedRead()]).toEqual([null, []]);
  });
});

describe("choosing the row of the room on screen", () => {
  it("joins it again when the person has just left it (D-125)", async () => {
    const setup = await shellAt([{ ...room("5", "Garden"), everyone: false }], "5");
    setup.store.updateChat({ id: "5", visiting: true });
    setup.selectChat("5");
    expect(world.asked.filter((url) => url.endsWith("/join"))).toEqual(["/api/w/rossi/chats/5/join"]);
  });
});

describe("an app on show going back to the bar", () => {
  it("puts the focus left in its frame in the chat's message box, as Ask Builder brings the chat to the front", async () => {
    vi.stubGlobal("document", { activeElement: { tagName: "IFRAME" }, addEventListener: () => {}, removeEventListener: () => {} });
    const openApps = useOpenApps("rossi");
    openApps.open({ slug: "bookings", name: "Bookings" });
    await shellAt([KITCHEN], "4");
    openApps.hide();
    await vi.waitFor(() => expect(world.focused).toEqual(["4"]));
    openApps.close("bookings");
  });
});
