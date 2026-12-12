import { describe, expect, it, vi } from "vitest";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";
import { nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app whose template needs AI, without it switched on (D-136): its frame (AppFrame.vue) shows the notice over the app,
// and once AI is switched on there the notice goes and the frame says AI is on for the app. The frame's collaborators
// are stand-ins.
stubGlobalForFile("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: "Back to Apps", leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
// The chat and the details are drawers of a Vuetify layout the app's page has; here, closed, they draw nothing.
vi.mock("vuetify/components/VNavigationDrawer", async () => {
  const { defineComponent } = await import("vue");
  return { VNavigationDrawer: defineComponent({ name: "VNavigationDrawer", setup: () => () => null }) };
});
for (const part of ["AppDetailsPanel", "AppNode", "ViewActions"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
// The app's own look wraps the frame's bar and screens, the notice among them.
vi.doMock("../../src/components/apps/AppTheme.vue", async () => {
  const { h } = await import("vue");
  return { default: { setup: (_props, { slots }) => () => h("div", { class: "app-theme" }, slots.default?.()) } };
});
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async () => ({
      app: { id: "1", slug: "shop", name: "Shop", kind: "app", connectedAccess: [] },
      definition: { home: "list", screens: { list: { content: [] } } },
      tables: [],
      version: { draft: false },
      needsAi: true,
      canManage: true
    }),
    query: async () => ({ records: [] })
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

/** The frame once its app was read, drawn. */
const opened = () => renderedWithPresses(AppFrame, {}, { drive: () => nextTurn() });

describe("an app that needs AI, in its frame", () => {
  it("shows the notice over the app", async () => {
    expect((await opened()).drawn.filter((each) => each.name === "AppNeedsAi").map((each) => each.props.slug)).toEqual(["shop"]);
  });

  it("once AI is switched on, the notice goes and the frame says AI is on for the app", async () => {
    const { drawn, setup } = await opened();
    pressOf(drawn, "AppNeedsAi", undefined, "onSwitched")();
    expect([setup.loaded.needsAi, setup.snackbar.text, setup.snackbar.color]).toEqual([false, "AI is on for Shop.", undefined]);
  });
});
