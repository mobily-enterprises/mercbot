import { createSSRApp, h, reactive, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app's details (D-35) are read when the person opens them, never with every open of the app: the panel sat in its
// closed drawer, which renders its content, so each open (and each reopen after a save) read the app's versions and its
// tables with their record counts. The panel is the real one, its reads counted at the apps routes' stand-ins; the drawer
// is Vuetify's own; the app's read answers when the test says.
const calls = vi.hoisted(() => ({ gets: [], queries: [], route: null, details: [] }));
stubGlobalForFile("window", {
  history: { state: null },
  location: { search: "", origin: "http://mercbot.test" },
  navigator: { maxTouchPoints: 0, userAgent: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  localStorage: { getItem: () => null, setItem: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {}
});
// The window above makes Vuetify draw its theme's styles into the page's head: a page with nowhere to keep them.
const element = () => ({ style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, appendChild() {}, remove() {}, nonce: "" });
stubGlobalForFile("document", { head: element(), documentElement: element(), body: element(), getElementById: () => null, createElement: element, querySelector: () => null, addEventListener() {}, removeEventListener() {} });
stubGlobalForFile("CSS", { supports: () => false, escape: (text) => text });
vi.mock("vue-router", () => ({
  useRoute: () => calls.route,
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("vuetify", () => ({ useDisplay: () => ({ smAndDown: ref(false), width: ref(1400) }), useTheme: () => ({ current: ref({ dark: false, colors: {} }) }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellWindowSizeClass", () => ({ useShellWindowSizeClass: () => ({ isCompact: ref(false) }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppTrail.js", () => ({ useAppTrail: () => ref([]) }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back to Apps"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/useTopAppBar.js", () => ({ useTopAppBar: () => ({ scrolled: ref(false), height: ref(64) }) }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppBotChat.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    // Each app's first screen has its own name, so a read of one app with the other's screens shows.
    get: (slug) => new Promise((resolve, reject) => calls.gets.push({ slug, refuse: (error) => reject(error), answer: () => resolve({
      app: { id: slug, slug, name: slug, kind: "app" },
      definition: { home: `${slug}_home`, screens: { [`${slug}_home`]: { data: { rows: { from: "things" } }, content: [] } } },
      tables: [],
      version: { draft: false }
    }) })),
    query: async (slug, body) => {
      calls.queries.push(`${slug}:${body.screen}`);
      return { records: [] };
    },
    // The details' reads: the app's versions and its tables with their record counts, and the home's pinned apps.
    versions: async (slug) => {
      calls.details.push(`versions:${slug}`);
      return { versions: [], more: false };
    },
    tables: async ({ app }) => {
      calls.details.push(`tables:${app}`);
      return { tables: [] };
    },
    list: async () => ({ apps: [], pins: [] })
  }
}));

// The frame, Vuetify's layout and its options are loaded as the file loads, so compiling them, the heavy part, is the
// file's preparation and never counted in a test's own time.
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const { VLayout } = await import("vuetify/components");
const { createVuetify } = await vi.importActual("vuetify");
const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
const { theme } = await import("../../src/theme/index.js");

/** The app's frame drawn once its app is read, its details open or not (`open`). */
async function drawn({ open }) {
  const app = createSSRApp({ render: () => h(VLayout, () => h(AppFrame)) });
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== AppFrame) return;
      await nextTurn();
      calls.gets[0].answer();
      await nextTurn();
      this.$.setupState.details = open;
    }
  });
  return renderToString(app);
}

beforeEach(() => {
  calls.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
  Object.assign(calls, { gets: [], queries: [], details: [] });
});

describe("an app's details", () => {
  it("aren't read when the app opens", async () => {
    await drawn({ open: false });
    expect(calls.queries).toEqual(["shop:shop_home"]);
    expect(calls.details).toEqual([]);
  });

  it("are read when the person opens them", async () => {
    await drawn({ open: true });
    expect(calls.details).toEqual(["versions:shop", "tables:shop"]);
  });
});
