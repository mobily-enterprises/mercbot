import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// BotApp Center (D-35) whose list of apps or tables couldn't be read: it says so, with Try again, never an empty home with
// no apps or tables. The apps routes are stand-ins that fail until the test says. It opens on My data, where the tables
// (read only when that tab is shown) and their Try again are.
const calls = vi.hoisted(() => ({ failing: true, lists: 0, retiredRefusal: null }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: { tab: "data" } }), useRouter: () => ({ replace: () => {}, push: () => {} }) }));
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
const failure = () => Promise.reject(Object.assign(new Error("Server error"), { status: 500 }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: () => {
      calls.lists += 1;
      return calls.failing ? failure() : Promise.resolve({ apps: [{ id: "1", slug: "shop", name: "Shop" }], pins: [], builder: null, canManage: true });
    },
    tables: () => (calls.failing ? failure() : Promise.resolve({ tables: [] })),
    retiredViews: async () => {
      if (calls.retiredRefusal) throw calls.retiredRefusal;
      return { views: [], apps: [{ app: "old-shop", title: "Old shop", icon: "apps", color: "#1E5BD8", removedAt: "2026-12-01T10:00:00Z" }] };
    }
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

describe("BotApp Center whose apps couldn't be read", () => {
  it("says the apps and the tables couldn't load, and shows them once Try again reads them", async () => {
    calls.failing = true;
    const page = bareMount(AppsHome);
    await promiseSteps();
    expect(page.setup.state.problem).toBe("The apps couldn't load. Something went wrong on Mercbot's side. Try again.");
    expect(page.setup.state.tablesProblem).toBe("The tables couldn't load. Something went wrong on Mercbot's side. Try again.");
    expect(page.setup.state.loading).toBe(false);
    calls.failing = false;
    await page.setup.load();
    await promiseSteps();
    expect(page.setup.state.problem).toBe("");
    expect(page.setup.state.tablesProblem).toBe("");
    expect(page.setup.state.apps.map((app) => app.slug)).toEqual(["shop"]);
    page.unmount();
  });
});

describe("BotApp Center whose Removed list couldn't be read", () => {
  it("says so in the server's words, and shows the list once Try again reads it", async () => {
    calls.failing = false;
    calls.retiredRefusal = Object.assign(new Error("Only the home's members can see what was removed."), { status: 403 });
    const page = bareMount(AppsHome);
    await promiseSteps();
    const failed = [page.setup.state.retiredProblem, page.setup.state.retired.length];
    calls.retiredRefusal = null;
    await page.setup.loadRetired();
    expect([failed, [page.setup.state.retiredProblem, page.setup.state.retired.map((tile) => tile.title)]]).toEqual([
      ["Only the home's members can see what was removed.", 0],
      ["", ["Old shop"]]
    ]);
    page.unmount();
  });

  it("says it couldn't load, never the words of a failure on the server's side", async () => {
    calls.failing = false;
    calls.retiredRefusal = Object.assign(new Error("Server error"), { status: 500 });
    const page = bareMount(AppsHome);
    await promiseSteps();
    calls.retiredRefusal = null;
    expect([page.setup.state.retiredProblem, page.setup.state.retired.length]).toEqual(["Removed apps and views couldn't load. Something went wrong on Mercbot's side. Try again.", 0]);
    page.unmount();
  });
});
