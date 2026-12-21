import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { childrenIn, elements, textOf } from "./ssrRendered.js";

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
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: {}, testedBadge: () => "Tested Nov 30, 2026", testedMeaning: () => "" }));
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

describe("a template's page", () => {
  it("holds the template's shape while it's read, and says what's loading to a screen reader", async () => {
    const html = await render(TemplatePage);
    expect([textOf(html), elements(html, /aria-?label="Loading the template"/u).length, html.includes("Loading…")]).toEqual(["Mercbot", 1, false]);
    expect(childrenIn(html, /class="mb-tpage__loading"/u), "the head's shape and the contents'").toHaveLength(2);
  });

  it("names the Mercbot team's mark for a screen reader, which Vuetify would otherwise hide", async () => {
    const html = await render(TemplatePage, { template: PANTRY });
    const mark = /<i\b[^>]*mb-tpage__verified[^>]*>/u.exec(html)?.[0] || "";
    expect([mark.includes('aria-label="Made by Mercbot"'), mark.includes('role="img"'), mark.includes('aria-hidden="true"')]).toEqual([true, true, false]);
  });

  // Apps are the home's own apps, which its Builder makes; what a template may use from outside are connected apps, as
  // help/bots.md names them (UX pass).
  it("names what the bot may use from outside Mercbot Connected accounts, never Apps, the home's own apps' name", async () => {
    const html = await render(TemplatePage, { template: PANTRY });
    const menu = /<nav class="mb-tcontents__menu"[\s\S]*?<\/nav>/u.exec(html)?.[0] || "";
    expect(textOf(menu)).toBe("Instructions What it's told to do Skills Playbooks it can run Routines Jobs it runs on its own Connected accounts What it can use");
  });

  // Its Add opens Mercbot with the template chosen, where Add bots shows all of it and the note that it may act on the
  // person's behalf before anything is added (D-43); the share page in between only asked for Add to Mercbot again (UX
  // pass).
  it("adds to Mercbot in one press: its Add opens Mercbot with the template chosen", async () => {
    const html = await render(TemplatePage, { template: PANTRY });
    expect(/<a[^>]*href="([^"]*)"[^>]*class="[^"]*\bmb-tpage__add\b[^"]*"|<a[^>]*class="[^"]*\bmb-tpage__add\b[^"]*"[^>]*href="([^"]*)"/u.exec(html)?.slice(1).find(Boolean))
      .toBe("/start?template=weekly-meal-planner");
  });

  it("says a template that isn't there isn't, with the way to every template", async () => {
    const html = await render(TemplatePage, { failed: "There's no bot template here." });
    const main = /<main[\s\S]*<\/main>/u.exec(html)?.[0] || "";
    expect([textOf(main), main.includes('href="/templates"')]).toEqual(["There's no bot template here. See every bot template", true]);
  });
});

describe("a template's share page", () => {
  it("holds the bot's card shape while it's read, and says what's loading to a screen reader", async () => {
    const html = await render(TemplateShare);
    const loading = elements(html, /aria-?label="Loading the bot"/u);
    expect([html.includes("Loading…"), loading.map((card) => card.class.split(" ").includes("mb-share__card"))]).toEqual([false, [true]]);
  });

  // A person's own copy has no accounts to create and no terms of use (D-81): whoever opens the link is its person, so the
  // card offers Add to Mercbot and nothing that leads nowhere (UX pass).
  it("offers adding the bot, with no account to create and no terms of use, which a person's own copy hasn't", async () => {
    const html = await render(TemplateShare, { template: PANTRY });
    expect(textOf(html)).toBe([
      "Mercbot Pantry Plans the week's dinners. Made by the Mercbot team. Once added, it may act on your behalf with the apps you",
      "connect, and it always asks before sending anything. You'll see everything it's told to do before you add it. Add to Mercbot"
    ].join(" "));
    expect(html).not.toContain('href="/auth/login"');
  });

  it("says a bot that isn't at the link isn't, with the way to the gallery, and no invitation to come back to it", async () => {
    const html = await render(TemplateShare, { failed: "There's no bot at this link. It may have been removed." });
    expect([textOf(html), html.includes('href="/templates"')]).toEqual(["Mercbot There's no bot at this link. It may have been removed. Browse Mercbot's templates", true]);
  });
});
