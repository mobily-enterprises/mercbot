import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { nextTurn } from "./settle.js";

// A home's gate (src/pages/w/[workspaceSlug].vue, D-36): while the person's homes load, before it knows the home is
// theirs, it shows the shell's loading look, as the home's first page does after it, so nothing stands blank and
// nothing jumps; once they're read, a home that isn't among them shows a card instead. The homes route, the router and
// the shell's navigation are stand-ins; the homes answer `homes.answer`, or never while it's null.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "you" }, query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, RouterView: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
// The person said where they are (countryAsk.vitest.js asks those who haven't).
vi.mock("../../src/components/mercbot/countryStep.js", () => ({ readCountry: async () => "AU" }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ canGoUp: { value: false }, up: () => {} }),
  useShellNavigationRuntime: () => ({ pageClose: { value: null } })
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {}, rememberHome: () => {} }));
const homes = vi.hoisted(() => ({ value: null, answer: null }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({
  useHomes: () => ({ homes, load: () => (homes.answer ? Promise.resolve(homes.answer) : new Promise(() => {})) })
}));
const { default: HomeGate } = await import("../../src/pages/w/[workspaceSlug].vue");

describe("a home's gate while the homes load", () => {
  it("shows the shell's loading look, the background and the sidebar's column, and tells a screen reader it's loading", async () => {
    const html = (await renderToString(createSSRApp({ render: () => h(HomeGate) }))).replace(/ data-v-[0-9a-f]+/gu, "");
    expect(html).toBe('<div class="mb-shell-loading" role="status" aria-busy="true"><div class="mb-shell-loading__sidebar"></div><span class="d-sr-only">Loading your home…</span></div>');
  });

  // An app's page (`?in=panel`, a BotApp in a frame of the home's page, D-185, D-202) goes on from index.html's app look
  // to the same shape, never the shell's sidebar column, until the app draws its own.
  it("in an app's page, shows the app's shape, its top bar and rows, and tells a screen reader it's loading", async () => {
    route.query = { in: "panel", on: "layer" };
    try {
      const html = (await renderToString(createSSRApp({ render: () => h(HomeGate) }))).replace(/ data-v-[0-9a-f]+|<!--[[\]]-->/gu, "");
      const row = `<div class="app-opening__row">${'<span class="app-opening__bone"></span>'.repeat(4)}</div>`;
      expect(html).toBe([
        '<div class="app-opening" role="status" aria-busy="true">',
        '<div class="app-opening__bar" aria-hidden="true"><span class="app-opening__bone app-opening__bone--close"></span><span class="app-opening__bone app-opening__bone--title"></span></div>',
        `<div class="app-opening__main" aria-hidden="true"><span class="app-opening__bone app-opening__bone--heading"></span>${row.repeat(6)}</div>`,
        '<span class="d-sr-only">Loading your home…</span></div>'
      ].join(""));
    } finally {
      route.query = {};
    }
  });
});

describe("a home that isn't one of the person's", () => {
  // A person's own copy has no invitations (D-81, config/public.js): the card offers their own homes and nothing to ask
  // anyone for (UX pass).
  it("says so and offers the person's own homes, with no invitation to ask for in a copy without invitations", async () => {
    const ROSSI = { id: "1", slug: "rossi", name: "Rossi" };
    Object.assign(homes, { value: [ROSSI], answer: [ROSSI] });
    try {
      let gate = null;
      const app = createSSRApp({ render: () => h(HomeGate) });
      app.component("RouterLink", RouterLinkAnchor);
      // The gate's address is /w/you: once the homes are read, "you" isn't among them.
      app.mixin({
        async serverPrefetch() {
          if (this.$.type !== HomeGate) return;
          await nextTurn();
          gate = this.$.setupState;
        }
      });
      const html = (await renderToString(app)).replaceAll("&#39;", "'");
      expect([gate.state, html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim(), /<a href="\/"[^>]*>/u.test(html)])
        .toEqual(["missing", "This home isn't one of yours Open one of your homes: R Rossi", true]);
    } finally {
      Object.assign(homes, { value: null, answer: null });
    }
  });
});
