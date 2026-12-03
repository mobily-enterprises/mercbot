import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A template's page and its share page (D-43): while the template is read they hold its shape, so nothing jumps when it
// comes; a template that isn't there says so with the way to the gallery; and the Mercbot team's mark beside "by
// Mercbot" has words for a screen reader. Rendered as the server renders them, in the state each test sets; the server's
// render writes a skeleton's ariaLabel as "arialabel", which the browser sets as aria-label.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({
  usePaths: () => ({ page: (path, { surface } = {}) => `/${surface || "templates"}${path === "/" ? "" : path}` })
}));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ authenticated: false }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {}, testedBadge: () => "Not tested yet", testedMeaning: () => "" }));
const { default: TemplatePage } = await import("../../src/components/templates/TemplatePage.vue");
const { default: TemplateShare } = await import("../../src/components/templates/TemplateShare.vue");

const PANTRY = { slug: "weekly-meal-planner", name: "Pantry", tag: "Meal planner", creator: "Mercbot", description: "Plans the week's dinners.", team: true, color: "#2E7D32", shape: "cloud", skills: [], routines: [], apps: [] };

/** The page's HTML with its state set to `state` (template, failed). */
async function render(page, state = {}) {
  const app = createSSRApp({ render: () => h(page) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:any(.*)*", component: { render: () => null } }] });
  app.use(router);
  await router.push("/templates/weekly-meal-planner");
  app.mixin({ serverPrefetch() { if (this.$.type === page) Object.assign(this.$.setupState, state); } });
  return (await renderToString(app)).replaceAll("&#39;", "'").replace(/ data-v-[0-9a-f]+|<!--[[\]]*-->/gu, "");
}
const words = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();

describe("a template's page", () => {
  it("holds the template's shape while it's read, and says what's loading to a screen reader", async () => {
    const html = await render(TemplatePage);
    expect([words(html), /<div[^>]*v-skeleton-loader[^>]*aria-?label="Loading the template"/u.test(html), html.includes("Loading…")])
      .toEqual(["Mercbot", true, false]);
  });

  it("names the Mercbot team's mark for a screen reader, which Vuetify would otherwise hide", async () => {
    const html = await render(TemplatePage, { template: PANTRY });
    const mark = /<i\b[^>]*mb-tpage__verified[^>]*>/u.exec(html)?.[0] || "";
    expect([mark.includes('aria-label="Made by Mercbot"'), mark.includes('role="img"'), mark.includes('aria-hidden="true"')]).toEqual([true, true, false]);
  });

  it("says a template that isn't there isn't, with the way to every template", async () => {
    const html = await render(TemplatePage, { failed: "There's no bot template here." });
    const main = /<main[\s\S]*<\/main>/u.exec(html)?.[0] || "";
    expect([words(main), main.includes('href="/templates"')]).toEqual(["There's no bot template here. See every bot template", true]);
  });
});

describe("a template's share page", () => {
  it("holds the bot's card shape while it's read, and says what's loading to a screen reader", async () => {
    const html = await render(TemplateShare);
    expect([html.includes("Loading…"), /<div[^>]*v-skeleton-loader[^>]*aria-?label="Loading the bot"/u.test(html)]).toEqual([false, true]);
  });

  it("says a bot that isn't at the link isn't, with the way to the gallery, and no invitation to come back to it", async () => {
    const html = await render(TemplateShare, { failed: "There's no bot at this link. It may have been removed." });
    expect([words(html), html.includes('href="/templates"')]).toEqual(["Mercbot There's no bot at this link. It may have been removed. Browse bot templates", true]);
  });
});
