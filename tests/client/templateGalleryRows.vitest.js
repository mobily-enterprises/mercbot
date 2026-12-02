import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The template gallery's page (TemplateBrowser.vue, D-43): each template's row opens its page, and its Add opens its
// share page. They're two links side by side, never one inside the other (a link can't hold another, and a screen
// reader or the keyboard would reach only one). Rendered as the server renders the page, with the gallery as it loaded.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface } = {}) => `/${surface || "templates"}${path}` })
}));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {}, testedBadge: () => "Not tested yet", testedMeaning: () => "" }));
const GALLERY = {
  categories: [{ id: "home", name: "Home" }],
  templates: [
    { slug: "weekly-meal-planner", name: "Pantry", tag: "Meal planner", creator: "Mercbot", description: "Plans the week's dinners.", category: "home", team: true, color: "#2E7D32", shape: "cloud" },
    { slug: "bill-tracker", name: "Ledger", tag: "Bill tracker", creator: "Mercbot", description: "Keeps the bills paid.", category: "home", team: true, color: "#1E86FC", shape: "cloud" }
  ]
};
const { default: TemplateBrowser } = await import("../../src/components/templates/TemplateBrowser.vue");
const { default: TemplateGallery } = await import("../../src/components/templates/TemplateGallery.vue");

async function galleryPage(page = TemplateBrowser) {
  const app = createSSRApp({ render: () => h(page) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:any(.*)*", component: { render: () => null } }] });
  app.use(router);
  await router.push("/templates");
  app.mixin({
    serverPrefetch() {
      if (this.$.type === TemplateBrowser) this.$.setupState.gallery = GALLERY;
    }
  });
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[[\]]*-->/gu, "");
}

describe("the template gallery's rows", () => {
  it("are each a link to the template's page beside an Add link to its share page, neither inside the other", async () => {
    const html = await galleryPage();
    const rows = html.slice(html.indexOf('aria-label="Home"'));
    const links = [...rows.matchAll(/<a\b[^>]*class="([^"]*)"[^>]*href="([^"]*)"[^>]*>|<a\b[^>]*href="([^"]*)"[^>]*class="([^"]*)"[^>]*>|<\/a>/gu)]
      .map((match) => (match[0] === "</a>" ? "end" : `${(match[1] || match[4]).split(" ")[0]} ${match[2] || match[3]}`));
    expect(links).toEqual([
      "mb-tbrowse__row /templates/weekly-meal-planner", "end", "mb-tbrowse__add /share/weekly-meal-planner", "end",
      "mb-tbrowse__row /templates/bill-tracker", "end", "mb-tbrowse__add /share/bill-tracker", "end"
    ]);
  });
});

describe("the public gallery's lead", () => {
  it("promises what a bot does first (D-203): it says what it does and starts on what's asked, with no interview", async () => {
    const html = await galleryPage(TemplateGallery);
    expect(html.match(/<p class="mb-gallery__lead">([^<]*)<\/p>/u)[1])
      .toBe("Ready-made bots for one job each. Each one says what it does, starts on what you ask, and asks before it sends anything.");
  });
});
