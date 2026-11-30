import { createSSRApp, h, nextTick, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The app's bar's leading control (D-167): the frame claims the shell's arrow as the app's close on its main screens and
// gives it back on the Settings page, its screens (D-168) and below them, where it is the shell's Up. The frame's collaborators are stand-ins; useAppExit
// is caught to see when the frame says the arrow closes.
vi.stubGlobal("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const caught = vi.hoisted(() => ({ closes: null, path: [], route: null, update: null }));
vi.mock("vue-router", () => ({
  useRoute: () => caught.route || ({ params: { workspaceSlug: "home", slug: "shop", path: caught.path }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: (guard) => {
    caught.update = guard;
  }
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
        navigation: { items: [{ screen: "list", label: "List" }, { screen: "items", label: "Items", settings: true }] },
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
  it("is the app's close on its main screens", async () => {
    expect(await closesOn([])).toBe(true);
    expect(await closesOn(["list"])).toBe(true);
  });

  it("is the shell's Up on the Settings page and on a Settings screen", async () => {
    expect(await closesOn(["settings"])).toBe(false);
    expect(await closesOn(["items"])).toBe(false);
  });

  it("is the shell's Up on a screen below the top level", async () => {
    expect(await closesOn(["item", "7"])).toBe(false);
  });
});

// D-161: on a move the screen on show stays until the next one's answers are in. The bar says where the person is on
// the screen they see: the address moving on to an item's page while the list still shows leaves the list's close.
describe("the app's bar while the next screen reads", () => {
  it("stays the screen on show's until the next one shows", async () => {
    caught.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
    try {
      const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
      const app = createSSRApp({ render: () => h(AppFrame) });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      await renderToString(app);
      for (let tick = 0; tick < 5; tick += 1) await nextTick();
      expect(caught.closes()).toBe(true);
      // The address moves on; nothing opens the item's screen here, as it waits for its answers.
      Object.assign(caught.route, { params: { ...caught.route.params, path: ["item", "7"] }, fullPath: "/w/home/apps/shop/item/7", path: "/w/home/apps/shop/item/7" });
      await nextTick();
      expect(caught.closes()).toBe(true);
    } finally {
      caught.route = null;
    }
  });
});

// A draft's preview stays a draft's (D-71): the shell's Up from a screen opened by a link, with no trail, goes to the
// route's declared parent, the app's first screen, which knows no ?version=draft; the frame keeps the draft on that move.
describe("Up in a draft's preview", () => {
  it("keeps the draft when a move inside the app would drop it, and lets another app open live", async () => {
    caught.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: ["item", "7"] }, query: { version: "draft" }, fullPath: "/w/home/apps/shop/item/7?version=draft", path: "/w/home/apps/shop/item/7" });
    try {
      const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
      const app = createSSRApp({ render: () => h(AppFrame) });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      await renderToString(app);
      const from = { params: { slug: "shop" }, query: { version: "draft" }, path: "/w/home/apps/shop/item/7" };
      expect(caught.update({ params: { slug: "shop" }, query: {}, path: "/w/home/apps/shop", hash: "" }, from))
        .toEqual({ path: "/w/home/apps/shop", query: { version: "draft" }, hash: "" });
      expect(caught.update({ params: { slug: "shop" }, query: { version: "draft" }, path: "/w/home/apps/shop", hash: "" }, from)).toBe(true);
      expect(caught.update({ params: { slug: "notes" }, query: {}, path: "/w/home/apps/notes", hash: "" }, from)).toBe(true);
    } finally {
      caught.route = null;
    }
  });
});

// D-168: with no trail (a link opened afresh), the shell's Up goes to the route's declared parent, the app's first screen
// at the app's own address; from a Settings screen the frame sends it to the Settings page instead, and from the Settings
// page it goes on to the first screen.
describe("Up with no trail", () => {
  it("goes from a Settings screen to the Settings page, and from the Settings page to the app's first screen", async () => {
    caught.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: ["items"] }, query: {}, fullPath: "/apps/shop/items", path: "/apps/shop/items" });
    try {
      const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
      const app = createSSRApp({ render: () => h(AppFrame) });
      app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
      await renderToString(app);
      for (let tick = 0; tick < 5; tick += 1) await nextTick();
      const up = { params: { slug: "shop" }, query: {}, path: "/apps/shop", hash: "" };
      expect(caught.update(up, { params: { slug: "shop" }, query: {}, path: "/apps/shop/items" })).toEqual({ path: "/apps/shop/settings", query: {}, hash: "" });
      expect(caught.update(up, { params: { slug: "shop" }, query: {}, path: "/apps/shop/settings" })).toBe(true);
      expect(caught.update({ ...up, path: "/apps/shop/list" }, { params: { slug: "shop" }, query: {}, path: "/apps/shop/items" })).toBe(true);
    } finally {
      caught.route = null;
    }
  });
});
