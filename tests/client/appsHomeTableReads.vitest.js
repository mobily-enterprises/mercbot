import { reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// BotApp Center's My data tab counts every table's records (GET /app-data/tables, one count per table on the server):
// the page reads it when that tab is shown, not on every visit to the apps, and a change to an app (its name, its
// picture) reads only the apps again, leaving the tables to be read when My data is next shown.
// The route the page reads its tab from, reactive as vue-router's is.
const route = reactive({ params: { workspaceSlug: "home" }, query: {} });
const calls = vi.hoisted(() => ({ lists: 0, tables: 0, retired: 0 }));
vi.mock("vue-router", () => ({
  useRoute: () => route,
  useRouter: () => ({ replace: ({ query }) => Object.assign(route, { query }), push: () => {} })
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: true } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_COLOURS: [{ value: "#1E5BD8", name: "Blue" }] }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    list: async () => {
      calls.lists += 1;
      return { apps: [{ id: "1", slug: "shop", name: "Shop" }], pins: [], builder: null, canManage: true };
    },
    tables: async () => {
      calls.tables += 1;
      return { tables: [{ id: "t1", key: "orders", label: "Orders", fields: [], count: calls.tables, usedBy: [] }] };
    },
    retiredViews: async () => {
      calls.retired += 1;
      return { views: [], apps: [] };
    }
  }
}));

const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
const settle = async () => {
  for (let tick = 0; tick < 10; tick += 1) await Promise.resolve();
};

describe("BotApp Center's tables and their counts", () => {
  it("are read when My data is shown, once, and again there only after a change to an app", async () => {
    Object.assign(calls, { lists: 0, tables: 0, retired: 0 });
    route.query = {};
    const page = bareMount(AppsHome);
    await settle();
    expect(calls).toEqual({ lists: 1, tables: 0, retired: 1 });
    expect(page.setup.state.apps.map((app) => app.slug)).toEqual(["shop"]);

    page.setup.tab = "data";
    await settle();
    expect(calls.tables).toBe(1);
    expect(page.setup.state.tables.map((table) => table.count)).toEqual([1]);

    // Back to the apps and to My data again: the tables already read are shown, not counted again.
    page.setup.tab = "apps";
    await settle();
    page.setup.tab = "data";
    await settle();
    expect(calls.tables).toBe(1);

    // An app renamed from its tile, on the apps: the apps are read again, the tables wait for My data.
    page.setup.tab = "apps";
    await settle();
    await page.setup.renamed("Store");
    await settle();
    expect(calls).toEqual({ lists: 2, tables: 1, retired: 2 });
    page.setup.tab = "data";
    await settle();
    expect(calls.tables).toBe(2);
    expect(page.setup.state.tables.map((table) => table.count)).toEqual([2]);
    page.unmount();
  });

  it("opened on My data reads them at once, and Try again there reads them again", async () => {
    Object.assign(calls, { lists: 0, tables: 0, retired: 0 });
    route.query = { tab: "data" };
    const page = bareMount(AppsHome);
    await settle();
    expect(calls.tables).toBe(1);
    await page.setup.load();
    await settle();
    expect(calls.tables).toBe(2);
    page.unmount();
  });
});
