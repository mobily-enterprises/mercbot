import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";

// BotApp Center's tabs when what they show couldn't be read or nothing matches: Get BotApps and Look say they couldn't
// load, in place, with Try again, never "No ready-made apps match" or the default look shown as the home's; Activity with
// filters on that finds nothing says nothing matches them and offers to clear them, which a first look's "No changes
// yet." doesn't. The apps routes are stand-ins that fail while the test says.
const server = vi.hoisted(() => ({ failing: true, events: [] }));
const route = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: ({ query }) => (route.query = query), push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
vi.mock("../../src/components/apps/AppTile.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/theme/palettes.js", async (importOriginal) => ({ ...(await importOriginal()), APP_SWATCHES: ["#1E5BD8"] }));
const failure = () => Promise.reject(Object.assign(new Error("Request failed with status 503."), { status: 503 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (_error, fallback) => fallback,
  appsApi: {
    templates: () => (server.failing ? failure() : Promise.resolve({ templates: [{ key: "shop", name: "Shopping", description: "", audiences: ["family"], abilities: [], tables: [], screens: 1 }], sharedTables: [], canManage: true })),
    theme: () => (server.failing ? failure() : Promise.resolve({ theme: { color: "#123456" }, timeZone: "Europe/Rome", canManage: true })),
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [] }),
    activity: async () => ({ events: server.events, actors: [] })
  }
}));
globalThis.Intl.supportedValuesOf ??= () => ["UTC"];
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");
const { default: AppsLook } = await import("../../src/components/apps/AppsLook.vue");
const { default: AppsActivity } = await import("../../src/components/apps/AppsActivity.vue");

describe("Get BotApps when the templates couldn't be read", () => {
  it("says so with Try again, and shows them once it reads them", async () => {
    server.failing = true;
    const tab = bareMount(AppsTemplates);
    await nextTurn();
    expect([tab.setup.problem, tab.setup.loading]).toEqual(["The ready-made apps couldn't load.", false]);
    server.failing = false;
    await tab.setup.load();
    expect([tab.setup.problem, tab.setup.templates.map((template) => template.key)]).toEqual(["", ["shop"]]);
    tab.unmount();
  });
});

describe("Look when the home's look couldn't be read", () => {
  it("says so with Try again rather than the default look as the home's, and shows it once it reads it", async () => {
    server.failing = true;
    const tab = bareMount(AppsLook);
    await nextTurn();
    expect([tab.setup.loadProblem, tab.setup.loading]).toEqual(["The look couldn't load.", false]);
    server.failing = false;
    await tab.setup.load();
    expect([tab.setup.loadProblem, tab.setup.draft.color, tab.setup.timeZone]).toEqual(["", "#123456", "Europe/Rome"]);
    tab.unmount();
  });
});

describe("Activity whose filters find nothing", () => {
  it("says nothing matches them, and clearing them reads every change again", async () => {
    server.events = [];
    const list = bareMount(AppsActivity);
    await nextTurn();
    expect([list.setup.filtered, list.setup.emptyText]).toEqual([false, "No changes yet."]);
    list.setup.filterFrom = "2026-12-01";
    await nextTurn();
    expect([list.setup.filtered, list.setup.emptyText]).toEqual([true, "No changes match these filters."]);
    list.setup.clearFilters();
    await nextTurn();
    expect([list.setup.filtered, list.setup.filterFrom]).toEqual([false, ""]);
    list.unmount();
  });
});
