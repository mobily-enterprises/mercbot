import { nextTick, reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The shell (MercbotShell.vue) while the person types a message: the sidebar shows other chats' drafts on their rows,
// never the open one's, so typing in the open chat hands the sidebar (its `drafts`, sidebarDrafts) nothing new and it
// isn't drawn again with each key: each drawing of the sidebar draws every one of its rows, 120 in a home of 120 rooms.
// Its other parts are stood in, as in shellStates.vitest.js; the drafts are the real ones (useDrafts), kept in a
// stand-in localStorage. The tests render components for the server, so what the sidebar is handed is read from the
// shell's own state.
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
let shell;

beforeEach(() => {
  world.route = reactive({ params: { workspaceSlug: "rossi" }, query: { chat: "1" } });
  const memory = new Map([["mercbot.chatDrafts", JSON.stringify({ 2: "Ask about the tiles" })]]);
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

describe("typing a message in the open chat", () => {
  it("hands the sidebar nothing new, which still shows the other chats' drafts", async () => {
    shell = bareMount(MercbotShell, { initialChats: [room("1", "Kitchen"), room("2", "Bathroom")] });
    const handed = new Set([shell.setup.sidebarDrafts]);
    expect(shell.setup.sidebarDrafts).toEqual({ 2: "Ask about the tiles" });
    for (const text of ["S", "Se", "See", "See you", "See you there"]) {
      shell.setup.currentDraft = text;
      await nextTick();
      handed.add(shell.setup.sidebarDrafts);
    }
    expect(shell.setup.drafts).toEqual({ 1: "See you there", 2: "Ask about the tiles" });
    expect(handed.size, "what the sidebar was handed while typing five keys").toBe(1);
    world.route.query = { chat: "2" };
    await nextTick();
    expect(shell.setup.sidebarDrafts, "the chat left shows its draft").toEqual({ 1: "See you there" });
  });
});
