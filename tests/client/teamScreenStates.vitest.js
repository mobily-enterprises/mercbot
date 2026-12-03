import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Add bots' A ready-made set (D-105, D-109) while the sets, or one set's bots, are on their way: rows in the shape of
// what comes, said to be loading, never a blank area. The routes are stand-ins held open.
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: () => new Promise(() => {}) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({}) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { team: () => new Promise(() => {}) } }));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

async function rendered(props) {
  const app = createSSRApp({ render: () => h(MercbotTeamScreen, props) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  return (await renderToString(app)).replace(/ data-v-[0-9a-f]+/gu, "");
}

describe("Add bots' sets while they load", () => {
  it("shows the list of sets in its shape, said to be loading", async () => {
    const html = await rendered({});
    expect(html).toMatch(/<div class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the sets">/u);
    expect(html.match(/class="v-skeleton-loader[ "]/gu)).toHaveLength(3);
  });

  it("shows a set's bots in their shape, said to be loading", async () => {
    const html = await rendered({ team: "family" });
    expect(html).toMatch(/<div class="mb-ctemp__loading" aria-busy="true" aria-label="Loading the set">/u);
    expect(html.match(/class="v-skeleton-loader[ "]/gu)).toHaveLength(3);
  });
});
