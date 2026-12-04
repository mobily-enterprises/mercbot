import { createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { nextTurn } from "./settle.js";

// BotApp Center in use (D-35): a change that fails says the page's own sentence when the connection was lost, never the
// transport's words, and the server's when it refused; the first-use "Create an app" tile and each table of My data are
// reached from the keyboard. The apps routes are stand-ins; what they answer is set per test.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "home" }, query: {} }));
const server = vi.hoisted(() => ({ pins: null, remove: null, tables: [] }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: false } }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: {
    list: async () => ({ apps: [{ id: "1", slug: "shop", name: "Shop", liveVersionId: "v1", updatedAt: new Date().toISOString() }], pins: [], builder: null, canManage: true }),
    tables: async () => ({ tables: server.tables }),
    retiredViews: async () => ({ views: [], apps: [] }),
    setPins: async () => server.pins(),
    removeApp: async () => server.remove()
  }
}));
const { buildHttpError, buildNetworkError } = await import("@jskit-ai/http-runtime/client");
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

/** BotApp Center on `tab`, its setup run through `steps` before it draws: what it drew. */
async function page(tab, steps) {
  route.query = tab === "apps" ? {} : { tab };
  const app = createSSRApp({ render: () => h(AppsHome) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  // vue-router's link, as the router draws it: an anchor to its address.
  app.component("RouterLink", { props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h("a", { href: props.to }, slots.default?.()) });
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === AppsHome) await steps(this.$.setupState);
    }
  });
  return renderToString(app);
}

describe("BotApp Center when a change fails", () => {
  it("says pinning didn't work when the connection was lost, never the transport's words", async () => {
    server.pins = () => Promise.reject(buildNetworkError(new TypeError("Failed to fetch")));
    let said = null;
    await page("apps", async (setup) => {
      await setup.load();
      await setup.togglePin({ id: "1", slug: "shop" });
      said = { ...setup.snackbar };
    });
    expect([said.text, said.color]).toEqual(["Pinning didn't work.", "error"]);
  });

  it("says the server's own words when it refused to remove an app", async () => {
    server.remove = () => Promise.reject(buildHttpError({ status: 403 }, { error: "Only the home's owners and admins can remove an app.", code: "apps_remove_forbidden" }));
    let said = null;
    await page("apps", async (setup) => {
      await setup.load();
      setup.removing = { slug: "shop", name: "Shop" };
      await setup.removeApp();
      said = { ...setup.snackbar };
    });
    expect([said.text, said.color]).toEqual(["Only the home's owners and admins can remove an app.", "error"]);
  });
});

describe("BotApp Center from the keyboard", () => {
  it("reaches the Create an app tile, which opens its explanation with Enter", async () => {
    const html = await page("apps", async (setup) => {
      await setup.load();
    });
    expect(html).toMatch(/<div[^>]*data-testid="create-app"[^>]*>/u);
    const tile = /<div[^>]*data-testid="create-app"[^>]*>/u.exec(html)[0];
    expect(tile).toContain('tabindex="0"');
    expect(tile).toContain('role="button"');
  });

  it("reaches each table of My data as a link to it", async () => {
    server.tables = [{ id: "t1", key: "orders", label: "Orders", fields: [], count: 3, usedBy: [] }];
    const html = await page("data", async (setup) => {
      setup.loadTables();
      await nextTurn();
    });
    expect(html).toMatch(/<a[^>]*href="\/w\/home\/apps\/data\/orders"[^>]*>Orders<\/a>/u);
  });
});
