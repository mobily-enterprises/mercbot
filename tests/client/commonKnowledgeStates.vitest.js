import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Settings → Bots' common knowledge (D-113) while its list is on its way: rows in the shape of what comes, said to be
// loading; and its Try again, after a list that didn't load, shows that again while it asks, rather than the failure.
// The route is a stand-in held open, or refusing, as each test says.
const route = vi.hoisted(() => ({ answer: () => new Promise(() => {}) }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { commonKnowledge: () => route.answer() } }));
const { default: MercbotSettingsCommonKnowledge } = await import("../../src/components/mercbot/MercbotSettingsCommonKnowledge.vue");
const { useCommonKnowledge } = await import("../../src/components/mercbot/useCommonKnowledge.js");

describe("the home's common knowledge while it loads", () => {
  it("shows two placeholder rows, said to be loading", async () => {
    const app = createSSRApp({ render: () => h(MercbotSettingsCommonKnowledge) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toMatch(/<div class="mb-set-card mb-common__loading"[^>]* aria-busy="true" aria-label="Loading common knowledge"[^>]*>/u);
    expect(html.match(/class="v-skeleton-loader[ "]/gu)).toHaveLength(2);
  });

  it("is loading again, not failed, while Try again asks", async () => {
    route.answer = async () => { throw Object.assign(new Error("down"), { status: 503 }); };
    const list = useCommonKnowledge({ onFailure: () => {} });
    await list.load();
    expect(list.loadFailed.value).toBe(true);
    route.answer = () => new Promise(() => {});
    list.load();
    expect([list.loadFailed.value, list.loaded.value]).toEqual([false, false]);
  });
});
