import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// A home's gate (src/pages/w/[workspaceSlug].vue, D-36): while the person's homes load, before it knows the home is
// theirs, it shows the shell's loading look, as the home's first page does after it, so nothing stands blank and
// nothing jumps. The homes route, the router and the shell's navigation are stand-ins; the homes never answer here.
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "you" }, query: {} }), RouterView: { render: () => null } }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/useShellNavigation", () => ({
  useShellNavigation: () => ({ canGoUp: { value: false }, up: () => {} }),
  useShellNavigationRuntime: () => ({ pageClose: { value: null } })
}));
vi.mock("../../src/components/mercbot/homeApi.js", () => ({ setCurrentHome: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ homes: { value: null }, load: () => new Promise(() => {}) }) }));
const { default: HomeGate } = await import("../../src/pages/w/[workspaceSlug].vue");

describe("a home's gate while the homes load", () => {
  it("shows the shell's loading look, the background and the sidebar's column, and tells a screen reader it's loading", async () => {
    const html = (await renderToString(createSSRApp({ render: () => h(HomeGate) }))).replace(/ data-v-[0-9a-f]+/gu, "");
    expect(html).toBe('<div class="mb-shell-loading" role="status" aria-busy="true"><div class="mb-shell-loading__sidebar"></div><span class="d-sr-only">Loading your home…</span></div>');
  });
});
