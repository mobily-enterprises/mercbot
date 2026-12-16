import { reactive, ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app's frame read as the address moves from one app to another (D-161: a newer move wins). The address is the
// test's; the app's read answers only when the test says, so a slower answer for the app left can come in last.
// The app's script functions are made at once, or, with `holding` set, when the test lets each go (`held`).
const calls = vi.hoisted(() => ({ gets: [], queries: [], route: null, holding: false, held: [] }));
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
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({
  browserFunctions: () => (calls.holding ? new Promise((resolve) => calls.held.push(() => resolve(null))) : Promise.resolve(null))
}));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppDetailsPanel.vue", () => ({ default: { render: () => null } }));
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
    }
  }
}));

const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const at = (slug) => ({ params: { slug }, fullPath: `/w/home/apps/${slug}`, path: `/w/home/apps/${slug}` });

describe("an app's frame moved on to another app", () => {
  it("shows the app it's at, even when the app it left answers last", async () => {
    calls.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
    calls.gets.length = 0;
    calls.queries.length = 0;
    const frame = bareMount(AppFrame);
    await promiseSteps();
    Object.assign(calls.route, at("notes"));
    Object.assign(calls.route.params, { slug: "notes" });
    await promiseSteps();
    expect(calls.gets.map((get) => get.slug)).toEqual(["shop", "notes"]);
    calls.gets[1].answer();
    await promiseSteps();
    calls.gets[0].answer();
    await promiseSteps();
    expect(frame.setup.loaded.app.slug).toBe("notes");
    expect(frame.setup.runtime.screenKey).toBe("notes_home");
    expect(calls.queries).toEqual(["notes:notes_home"]);
    frame.unmount();
  });

  it("shows the app it's at, even when the script functions of the app it left are made last", async () => {
    calls.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
    calls.gets.length = 0;
    calls.queries.length = 0;
    calls.held.length = 0;
    calls.holding = true;
    try {
      const frame = bareMount(AppFrame);
      await promiseSteps();
      calls.gets[0].answer();
      await promiseSteps();
      Object.assign(calls.route, at("notes"));
      Object.assign(calls.route.params, { slug: "notes" });
      await promiseSteps();
      calls.gets[1].answer();
      await promiseSteps();
      expect(calls.held.length).toBe(2);
      calls.held[1]();
      await promiseSteps();
      calls.held[0]();
      await promiseSteps();
      expect([frame.setup.loaded.app.slug, frame.setup.runtime.screenKey, calls.queries]).toEqual(["notes", "notes_home", ["notes:notes_home"]]);
      frame.unmount();
    } finally {
      calls.holding = false;
    }
  });
});

describe("an app's frame whose app couldn't be read", () => {
  it("says the server's words when it refused, and opens the app on Try again", async () => {
    calls.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" });
    calls.gets.length = 0;
    const frame = bareMount(AppFrame);
    await promiseSteps();
    calls.gets[0].refuse(Object.assign(new Error("Only members of this home can open its apps."), { status: 403 }));
    await promiseSteps();
    expect([frame.setup.problem, frame.setup.retryable]).toEqual(["Only members of this home can open its apps.", true]);
    frame.setup.reopenApp();
    await promiseSteps();
    calls.gets[1].answer();
    await promiseSteps();
    expect([frame.setup.problem, frame.setup.loaded.app.slug, frame.setup.runtime.screenKey]).toEqual(["", "shop", "shop_home"]);
    frame.unmount();
  });

  it("says there's no app at an address that isn't one, without Try again", async () => {
    calls.route = reactive({ params: { workspaceSlug: "home", slug: "gone", path: [] }, query: {}, fullPath: "/w/home/apps/gone", path: "/w/home/apps/gone" });
    calls.gets.length = 0;
    const frame = bareMount(AppFrame);
    await promiseSteps();
    calls.gets[0].refuse(Object.assign(new Error("Not found."), { status: 404 }));
    await promiseSteps();
    expect([frame.setup.problem, frame.setup.retryable]).toEqual(["There's no app or view at this address in this home. An app may have been removed, or a view retired.", false]);
    frame.unmount();
  });
});
