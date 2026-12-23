import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app's frame as it first opens. It shows one loading shape (D-224, UX pass): while the app loads, it draws the same
// bones as the page's first paint (index.html's app look, AppOpening.vue), a heading and rows of four, never a second,
// different skeleton. A change in a connected app that a button asked for and the person's approval rules ask about
// (D-136) is confirmed with Go ahead, as a bot's card does, never a bare "Confirm" (UX pass). The frame's collaborators
// are stand-ins; the confirmation dialogs are caught with what they're given. Both share one load of the frame, the
// whole app runtime.
stubGlobalForFile("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const caught = vi.hoisted(() => ({ closes: null, path: [], route: null, update: null, dialogs: [] }));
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
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent } = await import("vue");
  return {
    default: defineComponent({
      inheritAttrs: false,
      setup(_props, { attrs }) {
        caught.dialogs.push(attrs);
        return () => null;
      }
    })
  };
});
// The app's own area, which fences its CSS in the browser, as a plain box here.
vi.mock("../../src/components/apps/AppStyleArea.vue", () => ({ default: { setup: (_props, { slots }) => () => slots.default?.() } }));
for (const part of ["AppDetailsPanel", "AppNode", "ViewActions"]) {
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

// The frame (the whole app runtime) loads with the file, not inside a test's timed body.
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

describe("an app loading in its frame", () => {
  it("draws the first paint's rows, not a skeleton of its own", async () => {
    const app = createSSRApp({ render: () => h(AppFrame) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).not.toContain("v-skeleton-loader__table-tbody");
    const rows = html.match(/class="app-opening__row"[^]*?<\/div>/gu) || [];
    expect(rows.length).toBe(6);
    expect(rows[0].match(/app-opening__bone/gu).length).toBe(4);
  });
});

describe("confirming a change in a connected account", () => {
  it("says Go ahead on its button", async () => {
    caught.dialogs = [];
    const app = createSSRApp({ render: () => h(AppFrame) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    await renderToString(app);
    const connected = caught.dialogs.find((attrs) => attrs.text === "It's done as you, in this app's connected account.");
    expect(connected["confirm-label"] ?? connected.confirmLabel).toBe("Go ahead");
  });
});
