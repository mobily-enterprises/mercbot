import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// An app's or a view's own CSS (owner, 2026-10-30) restyles its area and nothing around it. The server scopes every rule
// to the area ([data-app-style="<id>"], appStyle.js) and puts `contain: paint` on it, but a rule of the app's own about
// the area itself comes after that one and overrides it (`:root { contain: none }`), or moves the area itself
// (`:root { position: fixed; inset: 0; z-index: 99999 }`) over Mercbot's bar, its navigation and the chats around it.
// So the area sits inside a fence its CSS can't select: an element around it, holding what it paints to its own box
// (`contain: paint`, which also holds a fixed part to it) and its stacking to itself (`isolation: isolate`).
// The page's style element is a stand-in (useAppStyle), which records the CSS it was given.
vi.stubGlobal("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const seen = vi.hoisted(() => ({ css: [] }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({
  useAppStyle: (css) => {
    seen.css.push(css.value);
  }
}));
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
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { get: () => new Promise(() => {}), query: async () => ({ records: [] }), builder: async () => ({ builder: null }) }
}));

// CSS that takes the server's fence down and puts the area over everything around it.
const HOSTILE = '[data-app-style="v1"] { contain: paint; isolation: isolate; }\n[data-app-style="v1"] { contain: none; position: fixed; inset: 0; z-index: 99999; }';
const FENCE = '<div class="app-style-fence" style="contain:paint;isolation:isolate;">';

/** The component's HTML, without its scope ids and Vue's fragment marks. */
async function render(component, props = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "").replace(/<!--[[\]]-->/gu, "");
}

describe("an app's own CSS", () => {
  it("shows a view's area inside a fence its CSS can't select", async () => {
    seen.css = [];
    const { default: AppViewBody } = await import("../../src/components/apps/AppViewBody.vue");
    const html = await render(AppViewBody, { slug: "deals", screen: { content: [] }, tables: [], area: "v1", css: HOSTILE });
    expect(html).toBe(`${FENCE}<div class="d-flex flex-column ga-4" data-app-style="v1"></div></div>`);
    expect(seen.css).toEqual([HOSTILE]);
  });

  it("puts no fence around an area with no CSS of its own", async () => {
    seen.css = [];
    const { default: AppViewBody } = await import("../../src/components/apps/AppViewBody.vue");
    const html = await render(AppViewBody, { slug: "deals", screen: { content: [] }, tables: [] });
    expect(html).toBe('<div class="app-style-fence" style=""><div class="d-flex flex-column ga-4"></div></div>');
    expect(seen.css).toEqual([""]);
  });

  it("shows an app's area, in its frame, inside the same fence", async () => {
    const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
    const html = await render(AppFrame);
    expect(html).toMatch(/<div class="app-style-fence app-style-fence--grow" style=""><div class="app-frame__body"/u);
  });
});
