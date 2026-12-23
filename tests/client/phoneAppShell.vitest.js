import { reactive } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// The shell (MercbotShell.vue) inside a phone app, mounted whole with its children stood in: its shortcuts (a long press
// on the app's icon) are the home the person is in, its Files and its Apps (phoneShortcuts.js), and a tapped one opens
// its page once. JSKIT's mobile runtime opens a tapped shortcut's page itself (mobileCapacitorRuntime's initialize, as
// the app boots), so the stand-in for JSKIT's mobile.appShortcuts below holds that listener from the start, as the app
// does. Every request waits: nothing here needs an answer.
const world = vi.hoisted(() => ({ pushed: [], route: null }));
vi.mock("@jskit-ai/http-runtime/client", async (original) => ({
  ...(await original()),
  createHttpClient: () => ({ request: () => new Promise(() => {}) })
}));
vi.mock("@jskit-ai/shell-web/client/error", () => ({ useShellWebErrorRuntime: () => ({ report: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/placement", async () => {
  const { ref } = await import("vue");
  return { useWebPlacementContext: () => ({ context: ref({ user: { id: 7, displayName: "Ada Rossi" } }) }) };
});
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ username: "ada" }) }));
vi.mock("vue-router", () => ({
  useRoute: () => world.route,
  useRouter: () => ({ replace: async () => {}, push: async (path) => { world.pushed.push(path); } })
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ width: { value: 400 } }) }));
vi.mock("../../src/components/mercbot/useChatEvents.js", () => ({ useChatEvents: () => ({ computerNews: { value: null } }) }));
vi.mock("../../src/components/mercbot/useShellKeys.js", () => ({
  useShellKeys: () => ({ positionHints: { value: false }, switchHighlightId: { value: "" } })
}));
vi.mock("../../src/components/mercbot/useShellTheme.js", () => ({ useShellTheme: () => ({ themePreference: { value: "system" }, setTheme: () => {} }) }));
vi.mock("../../src/components/mercbot/useDrafts.js", async () => {
  const { ref } = await import("vue");
  return { useDrafts: () => ({ drafts: ref({}), currentDraft: ref("") }) };
});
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
const { configurePhoneShortcuts } = await import("../../src/components/mercbot/phoneShortcuts.js");
const { setCurrentHome } = await import("../../src/components/mercbot/homeApi.js");
const { default: MercbotShell } = await import("../../src/components/mercbot/MercbotShell.vue");

/**
 * A stand-in for JSKIT's mobile.appShortcuts: the shortcuts set, and a tap heard by every listener, the way the plugin
 * tells each one. JSKIT's runtime listens from the start and opens the tapped shortcut's path.
 */
function phoneShortcuts() {
  const shown = [];
  const listeners = new Set();
  const paths = new Map();
  configurePhoneShortcuts({
    available: true,
    set: async (list) => {
      shown.push(list.map((shortcut) => shortcut.path));
      for (const shortcut of list) paths.set(shortcut.id, shortcut.path);
    },
    onShortcut: (handler) => {
      listeners.add(handler);
      return () => listeners.delete(handler);
    }
  });
  listeners.add(({ path }) => path && world.pushed.push(path));
  return { shown, tap: (id) => [...listeners].forEach((listener) => listener({ id, path: paths.get(id) || "" })) };
}

let shell = null;
beforeEach(() => {
  world.pushed = [];
  world.route = reactive({ params: { workspaceSlug: "rossi" }, query: {} });
  vi.stubGlobal("window", { localStorage: { getItem: () => null, setItem: () => {} }, addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
  setCurrentHome("rossi");
});
afterEach(() => {
  shell?.unmount();
  shell = null;
  configurePhoneShortcuts(null);
});

describe("the shell inside a phone app", () => {
  it("sets the home's shortcuts, and a tapped one opens its page once", async () => {
    const phone = phoneShortcuts();
    shell = bareMount(MercbotShell, { initialChats: [] });
    await nextTurn();
    expect(phone.shown).toEqual([["/w/rossi", "/w/rossi/files", "/w/rossi/apps"]]);
    phone.tap("files");
    expect(world.pushed).toEqual(["/w/rossi/files"]);
  });
});
