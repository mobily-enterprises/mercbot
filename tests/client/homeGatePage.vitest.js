import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// A home's gate (src/pages/w/[workspaceSlug].vue, D-36): while the person's homes load, before it knows the home is
// theirs, it shows the shell's loading look, as the home's first page does after it, so nothing stands blank and
// nothing jumps. The homes route, the router and the shell's navigation are stand-ins; the homes never answer here.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "you" }, query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, RouterView: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ canGoUp: { value: false }, up: () => {} }),
  useShellNavigationRuntime: () => ({ pageClose: { value: null } })
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {} }));
const homes = vi.hoisted(() => ({ value: null }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ homes, load: () => new Promise(() => {}) }) }));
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
    homes.value = [{ id: "1", slug: "rossi", name: "Rossi" }];
    try {
      const app = createSSRApp({ render: () => h(HomeGate) });
      app.component("RouterLink", { props: { to: { type: String, required: true } }, setup: (props, { slots }) => () => h("a", { href: props.to }, slots.default?.()) });
      app.mixin({ serverPrefetch() { if (this.$.type === HomeGate) this.$.setupState.state = "missing"; } });
      const html = (await renderToString(app)).replaceAll("&#39;", "'");
      expect([html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim(), /<a href="\/"[^>]*>/u.test(html)])
        .toEqual(["This home isn't one of yours Open one of your homes: R Rossi", true]);
    } finally {
      homes.value = null;
    }
  });
});
