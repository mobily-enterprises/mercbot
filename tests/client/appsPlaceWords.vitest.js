import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { rendered, textOf } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// BotApp Center found and named one way (normal-mode cleanup): its page shows its title, Get BotApps searches "ready-made
// apps", and asking the Builder is "Ask the Builder" where the part doesn't know the Builder's name, and its own name
// where it does (a renamed Builder, D-119). The apps routes are stand-ins; what they answer is set per test.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "home" }, query: {} }));
const server = vi.hoisted(() => ({ builder: { id: "3", name: "Mercbot", main: true } }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {}, push: async () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { name: "SelectField", render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: false } }));
vi.mock("@/components/mercbot/homeApi.js", async (original) => ({ ...(await original()), homePath: (path) => path, requestInHome: async () => ({}) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: {
    list: async () => ({ apps: [], pins: [], builder: server.builder, canManage: true }),
    tables: async () => ({ tables: [] }),
    retiredViews: async () => ({ views: [], apps: [] }),
    templates: async () => ({ templates: [], sharedTables: [], canManage: true }),
    scripts: async () => ({ scripts: [{ key: "check", summary: "Checks totals", kind: "action", settings: {}, version: 1, enabled: true, runs: [], tests: [], code: "" }], canManage: true, connected: null, aiWork: [] }),
    sending: async () => Promise.reject(new Error("not asked"))
  }
}));
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");
const { platformEntries } = await import("../../src/components/apps/appPanes.js");

/** BotApp Center's My BotApps, loaded: its HTML. */
const appsHome = async () => (await rendered(AppsHome, {}, (setup) => setup.load(), { components: { RouterLink: RouterLinkAnchor }, quiet: true })).html;

describe("BotApp Center's title", () => {
  it("shows BotApp Center as the page's heading, naming its main area", async () => {
    const html = await appsHome();
    expect([/<h1[^>]*>([^<]*)<\/h1>/u.exec(html)?.[1], /<main[^>]*aria-labelledby="([^"]+)"/u.exec(html)?.[1], /<h1[^>]*id="([^"]+)"/u.exec(html)?.[1]])
      .toEqual(["BotApp Center", "apps-home-title", "apps-home-title"]);
  });
});

describe("Get BotApps' search box", () => {
  it("is named and hinted Search ready-made apps", async () => {
    const { html } = await rendered(AppsTemplates, {}, (setup) => setup.load());
    expect(/<input[^>]*type="text"[^>]*>/u.exec(html)?.[0]).toMatch(/placeholder="Search ready-made apps"[^>]*aria-label="Search ready-made apps"/u);
  });
});

describe("asking the Builder", () => {
  it("is Ask the Builder in an app's phone menu", () => {
    expect(platformEntries({ settings: null })[1].map((entry) => entry.title)).toEqual(["Ask the Builder", "Point and ask", "App details"]);
  });

  it("is Ask the Builder to fix on a script in an app's Logic, which asks about it", async () => {
    const asked = [];
    const { drawn } = await renderedWithPresses(AppLogic, { slug: "shop", onAsk: (about) => asked.push(about) }, { drive: async (setup) => {
      await setup.load();
      setup.open = "check";
    } });
    pressOf(drawn, "MercbotPill", "Ask the Builder to fix")();
    expect(asked).toEqual(["script \"check\" (Checks totals): "]);
  });

  it("names a renamed Builder in BotApp Center's Create an app", async () => {
    server.builder = { id: "3", name: "Otto", main: false };
    try {
      expect(textOf(await appsHome())).toContain("Create an app Describe it to Otto and it builds it for you");
    } finally {
      server.builder = { id: "3", name: "Mercbot", main: true };
    }
  });
});
