import { readFileSync } from "node:fs";
import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The template gallery's page (TemplateBrowser.vue, D-43): each template's row opens its page, and its Add opens Mercbot
// with it chosen, where Add bots shows all of it before anything is added (UX pass: the share page in between asked for
// Add to Mercbot a second time). They're two links side by side, never one inside the other (a link can't hold another, and a screen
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

async function galleryPage(page = TemplateBrowser, { query = "" } = {}) {
  const app = createSSRApp({ render: () => h(page) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:any(.*)*", component: { render: () => null } }] });
  app.use(router);
  await router.push("/templates");
  app.mixin({
    serverPrefetch() {
      if (this.$.type !== TemplateBrowser) return;
      this.$.setupState.gallery = GALLERY;
      this.$.setupState.query = query;
    }
  });
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+|<!--[[\]]*-->/gu, "");
}

describe("the template gallery's rows", () => {
  it("are each a link to the template's page beside an Add link that opens Mercbot with it chosen, neither inside the other", async () => {
    const html = await galleryPage();
    const rows = html.slice(html.indexOf('aria-label="Home"'));
    const links = [...rows.matchAll(/<a\b[^>]*class="([^"]*)"[^>]*href="([^"]*)"[^>]*>|<a\b[^>]*href="([^"]*)"[^>]*class="([^"]*)"[^>]*>|<\/a>/gu)]
      .map((match) => (match[0] === "</a>" ? "end" : `${(match[1] || match[4]).split(" ").find((name) => name.startsWith("mb-tbrowse__"))} ${match[2] || match[3]}`));
    expect(links).toEqual([
      "mb-tbrowse__row /templates/weekly-meal-planner", "end", "mb-tbrowse__add /start/?template=weekly-meal-planner", "end",
      "mb-tbrowse__row /templates/bill-tracker", "end", "mb-tbrowse__add /start/?template=bill-tracker", "end"
    ]);
  });
});

describe("a row's Add", () => {
  it("is the neutral pill every filled button is (docs/ui-style.md, section 6)", async () => {
    const html = await galleryPage();
    const adds = [...html.matchAll(/<a\b[^>]*class="([^"]*\bmb-tbrowse__add\b[^"]*)"/gu)].map((match) => match[1].split(" ").sort().join(" "));
    expect(adds).toEqual(["mb-set-pill mb-tbrowse__add", "mb-set-pill mb-tbrowse__add"]);
  });
});

describe("the public gallery's lead", () => {
  it("promises what a bot does first (D-203): it says what it does and starts on what's asked, with no interview", async () => {
    const html = await galleryPage(TemplateGallery);
    expect(html.match(/<p class="mb-gallery__lead">([^<]*)<\/p>/u)[1])
      .toBe("Ready-made bots for one job each. Each one says what it does, starts on what you ask, and asks before it sends anything.");
  });
});

describe("a search that finds nothing", () => {
  it("says so and offers clearing the search, which brings every template back", async () => {
    const html = await galleryPage(TemplateBrowser, { query: "submarine" });
    const found = html.slice(html.indexOf(">", html.indexOf('class="mb-tbrowse__list"')) + 1);
    const words = found.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
    expect(words).toBe("Nothing found No bot, tag or creator has &quot;submarine&quot;. Clear search");
  });
});

describe("a row's Add and a section's View all", () => {
  // Read from the component's own styles: the client tests draw none.
  const css = readFileSync(new URL("../../src/components/templates/TemplateBrowser.vue", import.meta.url), "utf8").split("<style scoped>")[1].replace(/\/\*[\s\S]*?\*\//gu, "");
  const rule = (selector) => {
    const found = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/gu)].find(([, selectors]) => selectors.split(",").map((part) => part.trim()).includes(selector));
    return Object.fromEntries((found?.[2] || "").split(";").map((line) => line.split(":").map((part) => part.trim())).filter(([name]) => name));
  };

  it("each take a touch 48px high and at least 48px wide, centred on them, while they look as small as before", () => {
    const hitArea = { content: '""', position: "absolute", top: "50%", left: "50%", width: "max(100%, 48px)", height: "48px", transform: "translate(-50%, -50%)" };
    expect([rule(".mb-tbrowse__add::before"), rule(".mb-tbrowse__view-all::before")]).toEqual([hitArea, hitArea]);
    expect([rule(".mb-tbrowse__add"), rule(".mb-tbrowse__view-all")].map(({ position, padding, "font-size": size }) => ({ position, padding, size }))).toEqual([
      // Add is the neutral pill (MercbotPill, docs/ui-style.md section 6), which gives it its look: only its touch is its own.
      { position: "relative", padding: undefined, size: undefined },
      { position: "relative", padding: undefined, size: "13px" }
    ]);
  });
});
