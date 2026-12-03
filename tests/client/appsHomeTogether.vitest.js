import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// BotApp Center (D-35) opening: its apps and its Removed list (D-149) are read together, each answering for itself. The
// Removed list was asked for only once the apps had answered, one read after the other. The apps routes are stand-ins
// answering when the test says.
const calls = vi.hoisted(() => ({ asked: [], answers: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: false } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_COLOURS: [{ value: "#1E5BD8", name: "Blue" }] }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    list: () => {
      calls.asked.push("apps");
      return new Promise((resolve) => calls.answers.push(() => resolve({ apps: [{ id: "1", slug: "shop", name: "Shop" }], pins: [], builder: null, canManage: true })));
    },
    retiredViews: () => {
      calls.asked.push("removed");
      return new Promise((resolve) => calls.answers.push(() => resolve({ views: [], apps: [{ app: "notes", title: "Notes", icon: "apps", color: "#1E5BD8", removedAt: "2026-12-01" }] })));
    }
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("BotApp Center opening", () => {
  it("asks for its apps and its Removed list together, before either answers", async () => {
    const page = bareMount(AppsHome);
    await settle();
    expect([...calls.asked].sort()).toEqual(["apps", "removed"]);
    for (const answer of calls.answers) answer();
    await settle();
    expect([page.setup.state.apps.map((app) => app.slug), page.setup.state.retired.map((tile) => tile.key)]).toEqual([["shop"], ["notes"]]);
    page.unmount();
  });
});
