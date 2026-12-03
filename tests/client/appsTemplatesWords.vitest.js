import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Get BotApps (D-35, D-141) names one thing one way: what the home has already is "In this home", a template's and a
// shared table's alike; and a search that finds nothing offers to clear the filters in those words, as every other
// list does. The routes are stand-ins, read before the tab renders, as a browser shows them a moment after it opens.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsTemplates" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const route = vi.hoisted(() => ({ query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {} }));
const notices = vi.hoisted(() => []);
vi.mock("../../src/components/apps/appEmbed.js", () => ({ leaveNotice: (slug, notice) => notices.push([slug, notice]) }));
const template = (key, name, extra) => ({ key, name, description: `${name} for the home`, icon: "apps", color: "#1E5BD8", audiences: ["family"], abilities: [], tables: ["contacts"], tableNames: ["Contacts"], screens: 2, ...extra });
const listed = vi.hoisted(() => ({ canManage: true }));
const asked = vi.hoisted(() => ({ calls: [] }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askInChat: async (router, where) => asked.calls.push(where) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    templates: async () => ({
      templates: [template("crm", "CRM", { inHome: "crm" }), template("stock", "Stock", { tables: ["stock_items"], tableNames: ["Stock items"] })],
      sharedTables: [{ key: "contacts", label: "Contacts", description: "People.", inHome: true, linksTo: [] }],
      canManage: listed.canManage
    }),
    builder: async () => ({ builder: { id: "3", name: "Mercbot" } }),
    installTemplate: async () => ({ app: { slug: "stock", name: "Stock" }, errors: [], skipped: 0, aiOn: false, bot: { id: "8", name: "Restock" } })
  }
}));
const { default: AppsTemplates } = await import("../../src/components/apps/AppsTemplates.vue");
const words = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
async function render(query = {}, steps = null) {
  Object.assign(route, { query });
  const app = createSSRApp({ render: () => h(AppsTemplates) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  if (steps) {
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === AppsTemplates) await steps(this.$.setupState);
      }
    });
  }
  return words(await renderToString(app));
}

describe("Get BotApps' words", () => {
  it("says what the home has already as \"In this home\", for a template and a shared table alike", async () => {
    const text = await render();
    expect([text.match(/In (this|your) home/gu)]).toEqual([["In this home", "In this home"]]);
  });

  it("offers Clear filters when a search finds no template", async () => {
    const text = await render({ q: "submarine" });
    expect(text).toContain("No templates match. Clear filters");
  });
});

// A card names its tables as the home will see them, never their keys; and someone who can't install is given a way to
// ask the Builder, rather than only told to (UX pass).
describe("Get BotApps' cards", () => {
  it("name a template's tables as the home sees them", async () => {
    const text = await render();
    expect(text).toContain("2 screens · tables: Stock items");
    expect(text).not.toContain("stock_items");
  });

  it("offer someone who can't install an Ask the Builder that opens its chat with the request begun", async () => {
    listed.canManage = false;
    asked.calls = [];
    try {
      let setupState = null;
      const text = await render({}, async (setup) => {
        setupState = setup;
      });
      expect(text).toContain("Ask the Builder to install it");
      await setupState.askToInstall({ name: "Stock" });
      expect(asked.calls).toEqual([{ chat: "/", botId: "3", line: "Please install the ready-made app Stock for this home. ", keep: true }]);
    } finally {
      listed.canManage = true;
    }
  });
});

// Installing a template that comes with its bot says so (UX pass), rather than adding the bot without a word.
describe("installing a template with its bot", () => {
  it("says the draft is ready with its bot, by name", async () => {
    notices.length = 0;
    await render({}, async (setup) => {
      await setup.install({ key: "stock", name: "Stock", needs: null }, false);
    });
    expect(notices).toEqual([["stock", { text: "Stock is ready as a draft, with its bot, Restock. Preview it, then publish." }]]);
  });
});
