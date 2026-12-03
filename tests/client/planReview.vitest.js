import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { useBotPlan } from "../../src/components/mercbot/useBotPlan.js";

// Add bots' Suggested bots (D-109): a library bot's Read it all reads its whole template, and Hide it pressed before it arrives
// keeps it hidden. The templates route is a stand-in whose answer the test releases.
const read = vi.hoisted(() => ({ answer: null }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: () => new Promise((resolve) => { read.answer = resolve; }) }
}));
const { default: MercbotPlanReview } = await import("../../src/components/mercbot/MercbotPlanReview.vue");

const CHEF = { key: "library:chef", library: "chef", name: "Chef", tag: "Cooking", description: "Plans the meals.", shape: "cloud", color: "#FD690F", inHome: false };

describe("a library bot's View", () => {
  it("stays hidden when Hide is pressed before its template arrives", async () => {
    const planner = useBotPlan({ api: { suggestBots: async () => ({ plan: { bots: [CHEF], covered: [] } }), draftTemplate: async () => ({}) } });
    await planner.suggest("meals for the week");
    let shown = "unread";
    const app = createSSRApp({ render: () => h(MercbotPlanReview, { planner }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotPlanReview) return;
        const setup = this.$.setupState;
        const viewing = setup.view(CHEF);
        await setup.view(CHEF);
        read.answer({ slug: "chef", name: "Chef", instructions: "Plan the meals." });
        await viewing;
        shown = setup.viewing[CHEF.key];
      }
    });
    await renderToString(app);
    expect(shown).toBeUndefined();
  });
});

// A library bot's View on its way: the template's place holds the shape of its words, never a blank.
describe("a library bot's View, loading", () => {
  it("holds the template's shape with a skeleton while it loads", async () => {
    const planner = useBotPlan({ api: { suggestBots: async () => ({ plan: { bots: [CHEF], covered: [] } }), draftTemplate: async () => ({}) } });
    await planner.suggest("meals for the week");
    const app = createSSRApp({ render: () => h(MercbotPlanReview, { planner }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      serverPrefetch() {
        if (this.$.type === MercbotPlanReview) this.$.setupState.view(CHEF);
      }
    });
    const html = await renderToString(app);
    const loading = /<div class="mb-ctemp__loading"[^>]*>[\s\S]*?<\/div>/u.exec(html)?.[0] ?? "";
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('aria-label="Loading Chef"');
    expect(loading).toContain("v-skeleton-loader");
  });
});

// One name for reading a suggested bot's whole template: a library bot's is Read it all, as a new bot's is.
describe("a library bot's whole template", () => {
  it("opens with Read it all, as a new bot's does", async () => {
    const planner = useBotPlan({ api: { suggestBots: async () => ({ plan: { bots: [CHEF], covered: [] } }), draftTemplate: async () => ({}) } });
    await planner.suggest("meals for the week");
    const app = createSSRApp({ render: () => h(MercbotPlanReview, { planner }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    const link = /<button type="button" class="mb-plan__link"[^>]*aria-expanded="false"[^>]*>([^<]*)<\/button>/u.exec(html)?.[1]?.trim();
    expect(link).toBe("Read it all");
  });
});
