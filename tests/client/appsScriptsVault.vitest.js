import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The Scripts tab's web addresses when this server can't read their secret headers (no vault key, or another one than
// they were saved with): each such address is still listed, and says so in the person's words (webAccess.js list,
// `secretHeadersUnavailable`). The scripts route is a stand-in, read before the tab renders.
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "AppsScripts" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
vi.mock("vue-router", () => ({ useRoute: () => ({ params: {}, path: "/" }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    homeScripts: async () => ({
      scripts: [],
      webAccess: [
        { origin: "https://api.example.com", secretHeaders: [], secretHeadersUnavailable: true },
        { origin: "https://open.example.com", secretHeaders: [] }
      ],
      canManage: true
    })
  }
}));
const { default: AppsScripts } = await import("../../src/components/apps/AppsScripts.vue");

describe("the Scripts tab's web addresses", () => {
  it("say when their secret headers can't be read on this server", async () => {
    const app = createSSRApp({ render: () => h(AppsScripts) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    const notes = [...html.matchAll(/data-testid="web-secrets-unreadable"[^>]*>([\s\S]*?)<\/div>/gu)].map(([, inner]) => inner.replace(/<[^>]*>/gu, "").replaceAll("&#39;", "'").replace(/\s+/gu, " ").trim());
    expect(notes).toEqual([
      "Its secret headers can't be read on this server: its vault isn't set up with the key they were saved with. Whoever runs this copy of Mercbot sets that key (MERCBOT_VAULT_KEY)."
    ]);
  });
});
