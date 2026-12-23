import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// The shell (MercbotShell.vue) opening the person's private chat with another person for a part that hands them words to
// say (shellChat.js openPerson): the chat is made or found, opened, and the words are in its message box, never sent;
// a message the person has begun there is kept as it is. The shell is mounted whole, its children stood in; the router
// moves the address the test reads, and every request waits unless it's the home's lists or the private chat, noted by
// URL and method.
const world = vi.hoisted(() => ({ asked: [], route: null }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({
    request: async (url, options = {}) => {
      const address = String(url);
      world.asked.push(`${options.method || "GET"} ${address}`);
      if (address.endsWith("/api/w/rossi/people/5/direct")) return { chat: QUIET };
      if (address.endsWith("/api/w/rossi/people/6/direct")) throw Object.assign(new Error("That person isn't in this home."), { status: 404 });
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
const { default: MercbotShell } = await import("../../src/components/mercbot/MercbotShell.vue");

const CHEF = { id: "7", name: "Chef", color: "#E65100", shape: "cloud", isMain: true, archivedAt: null, createdAt: "2026-11-01T10:00:00.000Z" };
const place = { readUpTo: null, unread: false, pinPosition: null, sectionId: null, hidden: false, muted: false };
const KITCHEN = {
  id: "4", kind: "public", title: "Kitchen", everyone: true, directBotId: null, directPerson: null, archivedAt: null,
  lastActivityAt: "2026-12-01T10:00:00.000Z", people: [{ userId: "7", name: "Ada Rossi" }], bots: [], place, latest: null
};
/** Ada's private chat with Olive (user 5), as the server makes or finds it. */
const QUIET = {
  id: "12", kind: "direct", title: "", everyone: false, directBotId: null, directPerson: { userId: "5", name: "Olive" }, archivedAt: null,
  lastActivityAt: "2026-12-01T10:00:00.000Z", people: [{ userId: "7", name: "Ada Rossi" }, { userId: "5", name: "Olive" }], bots: [], place, latest: null
};
const WORDS = "Could you water the plants?";
let shell = null;

beforeEach(() => {
  world.asked = [];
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
  vi.unstubAllGlobals();
});

/** The shell at the Kitchen room, once it shows it. */
async function shellInKitchen(chats = [KITCHEN]) {
  world.route.query = { chat: "4" };
  shell = bareMount(MercbotShell, { initialChats: chats });
  await nextTurn();
  expect(shell.setup.currentChat?.id).toBe("4");
  return shell.setup;
}

/** The requests the shell sent that write (anything but a read). */
const writes = () => world.asked.filter((asked) => !asked.startsWith("GET "));

describe("a part opening the person's private chat with another person, with words to say", () => {
  it("opens it with the words in its message box, sending nothing", async () => {
    const setup = await shellInKitchen();
    await setup.openPerson("5", WORDS);
    expect([world.route.query.chat, setup.currentChat.id, setup.drafts["12"], writes()]).toEqual([
      "12", "12", WORDS, ["POST /api/w/rossi/people/5/direct"]
    ]);
  });

  // The part that asked puts itself away only once the chat is open (MercbotLowCreditCard.vue askOwner).
  it("answers whether the chat opened: yes, or no when it couldn't be made, the shell having said why", async () => {
    const setup = await shellInKitchen();
    expect([await setup.openPerson("5", WORDS), await setup.openPerson("6", WORDS)]).toEqual([true, false]);
  });

  it("keeps a message the person has begun there as it is", async () => {
    const setup = await shellInKitchen([KITCHEN, QUIET]);
    setup.drafts = { ...setup.drafts, 12: "About Sunday" };
    await setup.openPerson("5", WORDS);
    expect([setup.currentChat.id, setup.drafts["12"]]).toEqual(["12", "About Sunday"]);
  });
});
