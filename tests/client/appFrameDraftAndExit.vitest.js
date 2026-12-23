import { describe, expect, it, vi } from "vitest";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { wordsIn } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// What an app's frame (AppFrame.vue) draws and does around the app itself: the live app says a newer draft is waiting
// (21 Dec 2026), with a link to it; a step back through history that would leave the app is held and asked about
// (D-163), a close in the bar never is; and the details panel's restore and narrowing are said, and the app read again.
// The router, the server and the panel are stand-ins; the frame is drawn as the page would draw it.
stubGlobalForFile("window", { history: { state: null }, location: { search: "", origin: "http://mercbot.test" }, localStorage: { getItem: () => null, setItem: () => {} } });
stubGlobalForFile("CSS", { supports: () => false, escape: (text) => text });
const caught = vi.hoisted(() => ({ query: {}, answer: null, gets: 0, leaves: 0, popped: null, leaving: null, dialogs: [], panel: null }));
vi.mock("vue-router", async () => {
  const { defineComponent: component, h: draw } = await import("vue");
  return {
    // A link says where it goes, so the test reads it.
    RouterLink: component({ props: { to: { type: [String, Object], required: true } }, setup: (props, { slots }) => () => draw("a", { "data-to": encodeURIComponent(JSON.stringify(props.to)) }, slots.default?.()) }),
    useRoute: () => ({ params: { workspaceSlug: "home", slug: "shop", path: [] }, query: caught.query, fullPath: "/w/home/apps/shop", path: "/w/home/apps/shop" }),
    useRouter: () => ({ replace: () => {}, push: () => {}, afterEach: () => () => {}, options: { history: { listen: (heard) => { caught.popped = heard; return () => {}; } } } }),
    onBeforeRouteLeave: (guard) => {
      caught.leaving = guard;
    },
    onBeforeRouteUpdate: () => {}
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({
  useAppExit: () => ({ label: "Back to Apps", leave: () => { caught.leaves += 1; } })
}));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", async () => {
  const { defineComponent: component } = await import("vue");
  return { default: component({ inheritAttrs: false, setup(_props, { attrs }) { caught.dialogs.push(attrs); return () => null; } }) };
});
vi.mock("../../src/components/apps/AppDetailsPanel.vue", async () => {
  const { defineComponent: component } = await import("vue");
  // The frame loads the panel when it's first opened (defineAsyncComponent), which takes a module's default.
  return { __esModule: true, default: component({ inheritAttrs: false, setup(_props, { attrs }) { caught.panel = attrs; return () => null; } }) };
});
for (const part of ["AppNode", "ViewActions", "AppBotChat"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async () => {
      caught.gets += 1;
      return structuredClone(caught.answer);
    },
    query: async () => ({ records: [] }),
    builder: async () => ({ builder: null })
  }
}));

// The frame (the whole app runtime), Vuetify's layout and its options load with the file, not inside a test's timed body.
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");
const { VLayout } = await import("vuetify/components");
const { createVuetify } = await import("vuetify");
const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
const { theme } = await import("../../src/theme/index.js");

const SHOP = {
  app: { id: "1", slug: "shop", name: "Shop", kind: "app", draftVersionId: null },
  definition: { home: "list", screens: { list: { content: [] } } },
  tables: [],
  version: { draft: false }
};

/** The frame drawn at `query` for `answer`, once its read has come in and `then` has done what it does. */
async function drawn({ answer = SHOP, query = {}, then = () => {} } = {}) {
  Object.assign(caught, { query, answer, gets: 0, leaves: 0, popped: null, leaving: null, dialogs: [], panel: null });
  let setup = null;
  const app = createSSRApp({ render: () => h(VLayout, () => h(AppFrame)) });
  app.config.warnHandler = () => {};
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 1400, clientHeight: 800 } }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== AppFrame) return;
      setup = this.$.setupState;
      await nextTurn();
      await then(setup);
    }
  });
  const html = (await renderToString(app)).replaceAll("&quot;", "\"").replaceAll("&#39;", "'");
  return { html, setup };
}
const banner = (html) => wordsIn(html, /data-testid="app-draft-waiting"/u);
const WAITING = { ...SHOP, app: { ...SHOP.app, draftVersionId: "7" } };

describe("the live app with a newer draft waiting", () => {
  it("says so, with a link to the draft at the same address", async () => {
    const { html } = await drawn({ answer: WAITING, query: { tab: "2" } });
    expect([banner(html), [...html.matchAll(/data-to="([^"]*)"/gu)].map((link) => JSON.parse(decodeURIComponent(link[1])))])
      .toEqual([["A newer draft of Shop is waiting to be published. Open the draft"], [{ path: "/w/home/apps/shop", query: { tab: "2", version: "draft" } }]]);
  });

  it("with no draft waiting, says nothing of one", async () => {
    const { html } = await drawn();
    expect(banner(html)).toEqual([]);
  });

  it("on the draft itself, says nothing of one waiting", async () => {
    const { html } = await drawn({ answer: { ...WAITING, version: { draft: true } }, query: { version: "draft" } });
    expect(banner(html)).toEqual([]);
  });
});

describe("a step back that would leave the app", () => {
  const exitAsk = () => caught.dialogs.find((attrs) => attrs["data-testid"] === "app-exit-ask");

  it("is held, and the person is asked where it goes", async () => {
    let allowed = null;
    await drawn({ then: () => {
      caught.popped();
      allowed = caught.leaving({ fullPath: "/w/home/apps" });
    } });
    const ask = exitAsk();
    expect([allowed, ask.modelValue, ask.title, ask.text, caught.leaves]).toEqual([false, true, "Exit Shop?", "You'll leave Shop and go back to Apps.", 0]);
  });

  it("confirmed, leaves the app", async () => {
    await drawn({ then: () => {
      caught.popped();
      caught.leaving({ fullPath: "/w/home/apps" });
    } });
    exitAsk().onConfirm();
    expect(caught.leaves).toBe(1);
  });

  it("isn't asked about when it isn't a step back through history", async () => {
    let allowed = null;
    await drawn({ then: () => {
      allowed = caught.leaving({ fullPath: "/w/home/apps" });
    } });
    expect([allowed, exitAsk().modelValue]).toEqual([true, false]);
  });
});

describe("the details panel's changes to the app", () => {
  const opened = () => drawn({ then: (setup) => {
    setup.details = true;
  } });

  it("a restore says which version it made, and reads the app again", async () => {
    const { setup } = await opened();
    caught.panel.onRestored({ number: 5 });
    await nextTurn();
    expect([setup.snackbar.text, caught.gets]).toEqual(["Restored as version 5.", 2]);
  });

  it("a narrowing says which version it saved, and reads the app again", async () => {
    const { setup } = await opened();
    caught.panel.onNarrowed({ number: 5 });
    await nextTurn();
    expect([setup.snackbar.text, caught.gets]).toEqual(["Saved as version 5.", 2]);
  });
});
