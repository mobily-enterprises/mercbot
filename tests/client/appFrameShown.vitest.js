import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { expect, it, vi } from "vitest";
import { stubGlobalForFile } from "./fileGlobals.js";

// A kept-open app's frame hands useLiveData whether the page shows it (Speed pass, A-2; appHiddenLive.vitest.js has the
// rest). The frame, Vuetify and their stand-ins are set up as the file loads, so compiling the app frame, the heavy part,
// is the file's preparation and never counted in the test's own time.
const ORIGIN = "http://mercbot.test";
const posted = [];
// Every message listener the frame keeps (whether it shows, its app's new versions), each hearing every message.
const hearers = [];
const hear = (event) => hearers.forEach((handler) => handler(event));
const parent = { postMessage: (message, origin) => posted.push([message.action, origin]) };
stubGlobalForFile("window", {
  location: { search: "?in=panel&on=layer", origin: ORIGIN },
  history: { state: null },
  localStorage: { getItem: () => null, setItem: () => {} },
  navigator: { maxTouchPoints: 0, userAgent: "" },
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  parent,
  top: parent,
  addEventListener: (type, handler) => { if (type === "message") hearers.push(handler); },
  removeEventListener() {}
});
window.self = window;
// The window above makes Vuetify draw its theme's styles into the page's head: a page with nowhere to keep them.
const element = () => ({ style: { setProperty() {}, removeProperty() {} }, setAttribute() {}, appendChild() {}, remove() {}, nonce: "" });
stubGlobalForFile("document", { head: element(), documentElement: element(), body: element(), getElementById: () => null, createElement: element, querySelector: () => null, addEventListener() {}, removeEventListener() {} });
stubGlobalForFile("CSS", { supports: () => false, escape: (text) => text });
const caught = { visible: [] };
vi.doMock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: (_screen, isVisible) => { caught.visible.push(isVisible); return { catchUp: () => {} }; } }));
vi.doMock("vue-router", () => ({
  useRoute: () => ({ params: { workspaceSlug: "home", slug: "study", path: [] }, query: {}, fullPath: "/w/home/apps/study", path: "/w/home/apps/study" }),
  useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: () => {}
}));
vi.doMock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.doMock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.doMock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: "Back to Apps", leave: () => {} }) }));
vi.doMock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.doMock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.doMock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
for (const part of ["AppDetailsPanel", "AppTile", "AppNode", "AppTheme", "ViewActions"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.doMock("../../src/components/apps/appsApi.js", () => ({
  errorText: (_error, fallback) => fallback,
  appsApi: {
    get: async () => ({
      app: { id: "1", slug: "study", name: "Study", kind: "app" },
      definition: { home: "learn", screens: { learn: { data: {}, content: [{ type: "text", value: "Hello" }] } } },
      tables: [],
      version: { draft: false }
    }),
    query: async () => ({ records: [] }),
    builder: async () => ({ builder: null })
  }
}));
const { createVuetify } = await import("vuetify");
const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
const { theme } = await import("../../src/theme/index.js");
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const app = createSSRApp({ render: () => h(AppFrame) });
app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
await renderToString(app);

it("hands useLiveData whether the page shows it: shown until the page says it's hidden", () => {
  expect([posted.filter(([action]) => action === "ready"), caught.visible.length, caught.visible.map((visible) => visible())]).toEqual([[["ready", ORIGIN]], 2, [true, true]]);
  hear({ origin: ORIGIN, source: parent, data: { source: "mercbot-page", action: "shown", shown: false } });
  hear({ origin: "http://elsewhere.test", source: parent, data: { source: "mercbot-page", action: "shown", shown: true } });
  expect(caught.visible.map((visible) => visible())).toEqual([false, false]);
  hear({ origin: ORIGIN, source: parent, data: { source: "mercbot-page", action: "shown", shown: true } });
  expect(caught.visible.map((visible) => visible())).toEqual([true, true]);
});
