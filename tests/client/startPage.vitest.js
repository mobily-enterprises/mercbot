import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it, vi } from "vitest";

// Mercbot's main address (src/pages/index.vue, D-36): someone in no home yet is told how one is joined, never left
// with a title alone. The homes route and the router are stand-ins.
vi.mock("vue-router", () => ({ useRoute: () => ({ query: {} }), useRouter: () => ({ replace: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/mercbot/homesApi.js", () => ({ useHomes: () => ({ load: async () => [] }) }));
const { default: StartPage } = await import("../../src/pages/index.vue");

describe("the start page for someone in no home", () => {
  it("says they're in no home yet and that an invitation brings them into one", async () => {
    const app = createSSRApp({ render: () => h(StartPage) });
    app.mixin({ serverPrefetch() { if (this.$.type === StartPage) this.$.setupState.state = "none"; } });
    const html = (await renderToString(app)).replaceAll("&#39;", "'");
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim())
      .toBe("You're not in any home yet Ask someone in a home to invite you: their invitation brings you into it.");
  });
});

describe("the start page while the homes load", () => {
  it("shows the shell's loading look, the background and the sidebar's column, and tells a screen reader it's loading", async () => {
    const app = createSSRApp({ render: () => h(StartPage) });
    const html = (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
    expect(html).toBe('<div class="mb-shell-loading" role="status" aria-busy="true"><div class="mb-shell-loading__sidebar"></div><span class="d-sr-only">Loading your homes…</span></div>');
  });
});
