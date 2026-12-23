import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps, nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// The home's apps changed (mercbot:apps-changed): every change to an app that the sidebar's pinned apps and BotApp
// Center show (pinned, removed, brought back, its picture, its update, a view retired) tells the page, which reads the
// apps again (usePinnedApps). The apps routes are stand-ins that agree; the page's window is a stand-in that notes what
// it was told.
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: true } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_COLOURS: [{ value: "#1E5BD8", name: "Blue" }] }));
for (const part of ["AppIconPicker", "AppLogic", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
for (const part of ["MercbotConfirmDialog", "MercbotDialogFrame"]) {
  vi.doMock(`../../src/components/mercbot/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: async () => ({ apps: [{ id: "1", slug: "shop", name: "Shop", liveVersionId: "v1" }], pins: [], builder: null, canManage: true }),
    retiredViews: async () => ({ views: [], apps: [] }),
    versions: async () => ({ versions: [], more: false }),
    tables: async () => ({ tables: [] }),
    setPins: async (ids) => ({ pins: ids }),
    removeApp: async () => ({}),
    bringBack: async () => ({ title: "Shop" }),
    setAppIcon: async () => ({}),
    retireView: async () => ({})
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");
const { default: ViewActions } = await import("../../src/components/apps/ViewActions.vue");
const told = [];
stubGlobalForFile("window", { dispatchEvent: (event) => told.push(event.type) });
/** What the page was told while `work` ran. */
async function tellsWhile(work) {
  told.length = 0;
  await work();
  return [...told];
}

describe("BotApp Center tells the page its apps changed", () => {
  it("when an app is pinned or unpinned", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    expect(await tellsWhile(() => page.setup.togglePin({ id: "1", slug: "shop" }))).toEqual(["mercbot:apps-changed"]);
    page.unmount();
  });

  it("when an app is removed", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    page.setup.removing = { slug: "shop", name: "Shop" };
    expect(await tellsWhile(() => page.setup.removeApp())).toEqual(["mercbot:apps-changed"]);
    page.unmount();
  });

  it("when a removed app is brought back", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    expect(await tellsWhile(() => page.setup.bringBack({ key: "shop", title: "Shop" }))).toEqual(["mercbot:apps-changed"]);
    page.unmount();
  });

  it("when an app's picture is saved", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    page.setup.picking = { slug: "shop", name: "Shop" };
    expect(await tellsWhile(() => page.setup.saveIcon({ icon: "cart", color: "#1E5BD8" }))).toEqual(["mercbot:apps-changed"]);
    page.unmount();
  });

  it("when an app took its update", async () => {
    const page = bareMount(AppsHome);
    await promiseSteps();
    expect(await tellsWhile(() => page.setup.updated("Shop is on its new version."))).toEqual(["mercbot:apps-changed"]);
    page.unmount();
  });
});

describe("an app's details tell the page its apps changed", () => {
  const loaded = { app: { id: "1", slug: "shop", name: "Shop" }, definition: { screens: {} }, version: { number: 1 }, canManage: true };

  it("when it's pinned from there", async () => {
    const panel = bareMount(AppDetailsPanel, { loaded, home: "home" });
    await nextTurn();
    expect(panel.setup.pins).toEqual([]);
    expect(await tellsWhile(() => panel.setup.togglePin())).toEqual(["mercbot:apps-changed"]);
    panel.unmount();
  });

  it("when its picture is saved there", async () => {
    const panel = bareMount(AppDetailsPanel, { loaded, home: "home" });
    await promiseSteps();
    expect(await tellsWhile(() => panel.setup.saveIcon({ icon: "cart", color: "#1E5BD8" }))).toEqual(["mercbot:apps-changed"]);
    panel.unmount();
  });

  it("when it's removed there", async () => {
    const panel = bareMount(AppDetailsPanel, { loaded, home: "home" });
    await promiseSteps();
    expect(await tellsWhile(() => panel.setup.removeApp())).toEqual(["mercbot:apps-changed"]);
    panel.unmount();
  });
});

describe("a view tells the page the home's apps changed", () => {
  it("when it's retired", async () => {
    const actions = bareMount(ViewActions, { loaded: { app: { slug: "weekly", name: "Weekly" }, bot: null } });
    expect(await tellsWhile(() => actions.setup.retire())).toEqual(["mercbot:apps-changed"]);
    actions.unmount();
  });
});
