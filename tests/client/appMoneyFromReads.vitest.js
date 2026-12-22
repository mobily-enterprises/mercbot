import { reactive, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { formatMoney, useCurrencySource } from "@local/apps/shared";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Where a page learns the home's currency its money shows in: an app's frame from the app it opens (GET /apps/:slug), a
// view's card from its part (GET /apps/:slug/part?look=1); bare when the read says none. The reads are stand-ins answering
// the currency the test sets.
const calls = vi.hoisted(() => ({ currency: null, route: null }));
stubGlobalForFile("window", {
  history: { state: null },
  location: { search: "", origin: "http://mercbot.test" },
  navigator: { maxTouchPoints: 0, userAgent: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  localStorage: { getItem: () => null, setItem: () => {} },
  addEventListener: () => {},
  removeEventListener: () => {}
});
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
vi.mock("../../src/components/apps/AppViewBody.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppDetailsPanel.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppBotChat.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async (slug) => ({
      app: { id: slug, slug, name: slug, kind: "app" },
      definition: { home: "home", screens: { home: { content: [] } } },
      tables: [],
      version: { draft: false },
      timeZone: "Europe/Rome",
      currency: calls.currency
    }),
    query: async () => ({ records: [] }),
    viewPart: async (slug) => ({ app: { id: "v1", slug, name: "Deals" }, screen: { content: [] }, tables: [], style: "", theme: {}, currency: calls.currency })
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const { cardRead } = await import("../../src/components/apps/ViewSurface.vue");

afterEach(() => useCurrencySource(() => null));

/** An app's frame opened on the app at `slug`, its read answering `currency`. */
async function opened(slug, currency) {
  calls.currency = currency;
  calls.route = reactive({ params: { workspaceSlug: "home", slug, path: [] }, query: {}, fullPath: `/w/home/apps/${slug}`, path: `/w/home/apps/${slug}` });
  const frame = bareMount(AppFrame);
  await promiseSteps();
  return frame;
}

describe("an app's frame", () => {
  it("shows money in the currency the app's read gives, and bare when it gives none", async () => {
    const frame = await opened("shop", "EUR");
    expect([frame.setup.loaded.app.slug, formatMoney(123456)]).toEqual(["shop", "€1,234.56"]);
    frame.unmount();
    const bare = await opened("notes", null);
    expect([bare.setup.loaded.app.slug, formatMoney(123456)]).toEqual(["notes", "1,234.56"]);
    bare.unmount();
  });
});

describe("a view's card", () => {
  it("shows money in the currency its part's read gives", async () => {
    calls.currency = "GBP";
    const { read, release } = cardRead("deals");
    await read;
    expect(formatMoney(250)).toBe("£2.50");
    release();
  });
});
