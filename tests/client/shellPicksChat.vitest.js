import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// A chat chosen in the sidebar while an app is on show over the chats (D-202, amended 2026-12-12): the chats come back
// on show, the app staying open in the bar, whether the chat is a room, a person or a bot, and the one behind the app
// too. The shell's other parts are stood in, as in shellTypingSidebar.vitest.js; the open apps are the real ones
// (useOpenApps), kept in a stand-in localStorage; a person's and a bot's chat are made by a stand-in route that never
// answers, so the chats show at the click, before it does.
const world = vi.hoisted(() => ({ reports: [], panel: null, answer: () => new Promise(() => {}) }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({ request: (url) => world.answer(String(url)) })
}));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: (entry) => world.reports.push(entry) }) }));
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { ref } = await import("vue");
  return { useWebPlacementContext: () => ({ context: ref({ user: { id: 7, displayName: "Ada Rossi" } }) }) };
});
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ username: "ada" }) }));
vi.mock("vue-router", () => ({
  useRoute: () => world.route,
  useRouter: () => ({ replace: async () => {}, push: async () => {} })
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 1280 } }) }));
vi.mock("../../src/components/mercbot/useChatEvents.js", () => ({ useChatEvents: () => ({ computerNews: { value: null } }) }));
vi.mock("../../src/components/mercbot/useShellKeys.js", () => ({
  useShellKeys: () => ({ positionHints: { value: false }, switchHighlightId: { value: "" } })
}));
vi.mock("../../src/components/mercbot/useShellTheme.js", () => ({ useShellTheme: () => ({ themePreference: { value: "system" }, setTheme: () => {} }) }));
vi.mock("../../src/components/mercbot/builderBot.js", () => ({ loadBuilderBot: async () => {} }));
const { stub } = vi.hoisted(() => ({ stub: () => ({ default: { render: () => null } }) }));
vi.mock("../../src/components/mercbot/MercbotChatPanel.vue", () => ({
  default: { props: ["chat", "loading", "hasChats"], setup(props, { attrs }) { world.panel = props; world.panelAttrs = attrs; return () => null; } }
}));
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

const room = (id, title) => ({ id, kind: "public", title, everyone: false, directBotId: null, directPerson: null, archivedAt: null,
  people: [], bots: [], latest: null, lastActivityAt: "2026-12-01T10:00:00.000Z", place: { pinPosition: null, unread: false } });
const CONTACTS = { slug: "contacts", name: "Contacts", icon: "person", color: "blue", path: "/apps/contacts" };
let shell;
// Each test opens a home of its own: a home's open apps are kept once for the page (useOpenApps).
let home = 0;

beforeEach(() => {
  home += 1;
  world.route = reactive({ params: { workspaceSlug: `rossi${home}` }, query: { chat: "1" } });
  const memory = new Map([[`mercbot.openApps.rossi${home}`, JSON.stringify({ apps: [CONTACTS], active: "contacts", beside: "" })]]);
  vi.stubGlobal("window", {
    localStorage: { getItem: (key) => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, String(value)) },
    addEventListener: () => {},
    removeEventListener: () => {}
  });
  vi.stubGlobal("localStorage", window.localStorage);
  vi.stubGlobal("navigator", { onLine: true });
  setCurrentHome(`rossi${home}`);
});
afterEach(() => {
  shell?.unmount();
  shell = null;
  vi.unstubAllGlobals();
});

/** What the bar shows after the sidebar picks `id` with Contacts on show over the chats. */
async function picked(id) {
  shell = bareMount(MercbotShell, { initialChats: [room("1", "Kitchen"), room("2", "Bathroom")] });
  expect(shell.setup.dock.state.active, "Contacts on show before the pick").toBe("contacts");
  shell.setup.selectChat(id);
  await nextTick();
  const { active, apps } = shell.setup.dock.state;
  return { active, apps: apps.map((app) => app.slug) };
}

describe("a chat chosen in the sidebar while an app is on show", () => {
  it("shows the chats for a room, the app staying in the bar", async () => {
    expect(await picked("2")).toEqual({ active: "", apps: ["contacts"] });
  });

  it("shows the chats for the room already behind the app", async () => {
    expect(await picked("1")).toEqual({ active: "", apps: ["contacts"] });
  });

  it("shows the chats for a person at the click, before their chat is made", async () => {
    expect(await picked("person:12")).toEqual({ active: "", apps: ["contacts"] });
  });

  it("shows the chats for a bot at the click, before its chat is made", async () => {
    expect(await picked("bot:4")).toEqual({ active: "", apps: ["contacts"] });
  });
});
