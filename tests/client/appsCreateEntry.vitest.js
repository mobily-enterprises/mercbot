import { createSSRApp, h, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A returning person in BotApp Center (D-235, amending D-158): the Create an app tile has gone once its dialog was read,
// and a compact Create an app in My BotApps opens the Builder's chat, with the start of a request ready to finish.
const asked = vi.hoisted(() => ({ calls: [] }));
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ replace: () => {}, push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: true } }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askInChat: async (router, where) => asked.calls.push(where) }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: {
    list: async () => ({ apps: [{ id: "1", slug: "shop", name: "Shop", liveVersionId: "v1", updatedAt: new Date().toISOString() }], pins: [], builder: { id: "3", name: "Mercbot" }, canManage: true }),
    tables: async () => ({ tables: [] }),
    retiredViews: async () => ({ views: [], apps: [] })
  }
}));
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

async function page(steps) {
  const app = createSSRApp({ render: () => h(AppsHome) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.config.warnHandler = () => {};
  app.component("RouterLink", { props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h("a", { href: props.to }, slots.default?.()) });
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === AppsHome) await steps(this.$.setupState);
    }
  });
  return renderToString(app);
}

describe("BotApp Center for a returning person", () => {
  it("offers a compact Create an app, which opens the Builder's chat with a request to finish", async () => {
    let setupState = null;
    const html = await page(async (setup) => {
      await setup.load();
      setupState = setup;
    });
    expect(html).not.toContain('data-testid="create-app"');
    expect(html).toMatch(/data-testid="create-app-entry"[^>]*>[\s\S]*?Create an app/u);
    await setupState.newApp();
    expect(asked.calls).toEqual([{ chat: "/w/home/", botId: "3", line: "I'd like an app for ", keep: true }]);
  });
});
