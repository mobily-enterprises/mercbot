import { describe, expect, it, vi } from "vitest";
import { rendered } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// An app's or a view's own CSS (owner, 2026-10-30) restyles its area and nothing around it. The server scopes every rule
// to the area ([data-app-style="<id>"], appStyle.js) and puts `contain: paint` on it, but a rule of the app's own about
// the area itself comes after that one and overrides it (`:root { contain: none }`), or moves the area itself
// (`:root { position: fixed; inset: 0; z-index: 99999 }`) over Mercbot's bar, its navigation and the chats around it.
// So the area sits inside a fence its CSS can't select: an element around it, holding what it paints to its own box
// (`contain: paint`, which also holds a fixed part to it) and its stacking to itself (`isolation: isolate`).
// The page's style element is a stand-in (useAppStyle), which records the CSS it was given.
stubGlobalForFile("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const seen = vi.hoisted(() => ({ css: [] }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({
  useAppStyle: (css) => {
    seen.css.push(css.value);
  }
}));
// The frame's chat and details are drawers of the page's Vuetify layout; closed, they draw nothing.
vi.mock("vuetify/components/VNavigationDrawer", async () => {
  const { defineComponent } = await import("vue");
  return { VNavigationDrawer: defineComponent({ name: "VNavigationDrawer", setup: () => () => null }) };
});
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: {}, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: "Back to Apps", leave: () => {} }) }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
for (const part of ["AppDetailsPanel", "AppNode", "ViewActions"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
// The app's look draws what it wraps.
vi.doMock("../../src/components/apps/AppTheme.vue", () => ({ default: { render() { return this.$slots.default?.(); } } }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  // The app, its CSS the one that takes the server's fence down (HOSTILE, scoped to its id, as the server scopes it).
  appsApi: {
    get: async () => ({
      app: { id: "v1", slug: "shop", name: "Shop", kind: "app" },
      definition: { home: "list", screens: { list: { content: [] } } },
      tables: [],
      version: { draft: false, summary: "" },
      style: HOSTILE
    }),
    query: async () => ({ records: [] }),
    builder: async () => ({ builder: null })
  }
}));

// CSS that takes the server's fence down and puts the area over everything around it.
const HOSTILE = vi.hoisted(() => '[data-app-style="v1"] { contain: paint; isolation: isolate; }\n[data-app-style="v1"] { contain: none; position: fixed; inset: 0; z-index: 99999; }');
const FENCE = '<div class="app-style-fence" style="contain:paint;isolation:isolate;">';

/** The component's HTML, once `drive` has done with its state, without its scope ids and Vue's fragment marks. */
const render = async (component, props, drive) => (await rendered(component, props, drive)).html.replace(/<!--[[\]]-->/gu, "");

// The components load with the file, not inside a test's timed body (the frame is the whole app runtime).
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const { default: AppViewBody } = await import("../../src/components/apps/AppViewBody.vue");

describe("an app's own CSS", () => {
  it("shows a view's area inside a fence its CSS can't select", async () => {
    seen.css = [];
    const html = await render(AppViewBody, { slug: "deals", screen: { content: [] }, tables: [], area: "v1", css: HOSTILE });
    expect(html).toBe(`${FENCE}<div class="d-flex flex-column ga-4" data-app-style="v1"></div></div>`);
    expect(seen.css).toEqual([HOSTILE]);
  });

  it("puts no fence around an area with no CSS of its own", async () => {
    seen.css = [];
    const html = await render(AppViewBody, { slug: "deals", screen: { content: [] }, tables: [] });
    expect(html).toBe('<div class="app-style-fence" style=""><div class="d-flex flex-column ga-4"></div></div>');
    expect(seen.css).toEqual([""]);
  });

  it("shows an app's area, in its frame, inside the same fence", async () => {
    seen.css = [];
    const html = await render(AppFrame, {}, promiseSteps);
    expect(html).toContain(`${FENCE.replace('class="app-style-fence"', 'class="app-style-fence app-style-fence--grow"')}<div class="app-frame__body"`);
    expect(html).toMatch(/<div class="app-frame__body"[^>]*data-app-style="v1"/u);
    expect(seen.css).toEqual([HOSTILE]);
  });
});
