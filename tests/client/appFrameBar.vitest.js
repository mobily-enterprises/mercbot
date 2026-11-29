import { createSSRApp, h, nextTick } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The app's bar's leading control (D-167): the frame claims the shell's arrow as the app's close on its top-level
// screens and gives it back below them, where it is the shell's Up. The frame's collaborators are stand-ins; useAppExit
// is caught to see when the frame says the arrow closes.
vi.stubGlobal("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const caught = vi.hoisted(() => ({ closes: null, path: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "home", slug: "shop", path: caught.path }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {}
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({
  useAppExit: (_app, { closes }) => {
    caught.closes = closes;
    return { label: "Back to Apps", leave: () => {} };
  }
}));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
for (const part of ["AppDetailsPanel", "AppNode", "AppTheme", "ViewActions"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async () => ({
      app: { id: "1", slug: "shop", name: "Shop", kind: "app" },
      definition: {
        home: "list",
        navigation: { style: "rail", items: [{ screen: "list", label: "List" }, { screen: "items", label: "Items", settings: true }] },
        screens: { list: { content: [] }, items: { content: [] }, item: { params: { id: { type: "string" } }, parent: "items", content: [] } }
      },
      tables: [],
      version: { draft: false }
    }),
    query: async () => ({ records: [] }),
    builder: async () => ({ builder: null })
  }
}));

/** Whether the frame's arrow closes the app on the screen at `path`, once the app has loaded. */
async function closesOn(path) {
  caught.path = path;
  caught.closes = null;
  const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
  const app = createSSRApp({ render: () => h(AppFrame) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  await renderToString(app);
  for (let tick = 0; tick < 5; tick += 1) await nextTick();
  return caught.closes();
}

describe("the app's leading control", () => {
  it("is the app's close on its first screen and on a Settings screen", async () => {
    expect(await closesOn([])).toBe(true);
    expect(await closesOn(["items"])).toBe(true);
  });

  it("is the shell's Up on a screen below the top level", async () => {
    expect(await closesOn(["item", "7"])).toBe(false);
  });
});
