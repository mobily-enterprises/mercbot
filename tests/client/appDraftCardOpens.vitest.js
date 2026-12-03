import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// The Builder's draft card in a chat (D-35, D-71): once the person publishes it there, the card leads on to the app it
// made, live, at its own address (a preview of the draft it had open is no more), rather than ending at "Published as
// version 3." The routes and the way an app opens are stand-ins.
const calls = vi.hoisted(() => ({ opened: [] }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app, path = "") => calls.opened.push([app.slug, path]) }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: { publish: async () => ({ number: 3 }) }
}));
const { default: MercbotAppDraftCard } = await import("../../src/components/apps/MercbotAppDraftCard.vue");

describe("an app draft's card", () => {
  it("offers to open the app it published, live", async () => {
    const message = { body: { slug: "pantry", name: "Pantry", summary: "Adds a shopping list" } };
    const app = createSSRApp({ render: () => h(MercbotAppDraftCard, { message }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== MercbotAppDraftCard) return;
        await this.$.setupState.publish();
        this.$.setupState.openLive();
      }
    });
    const html = await renderToString(app);
    const buttons = [...html.matchAll(/<button[\s\S]*?<\/button>/gu)].map(([button]) => button.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim());
    expect([html.includes("Published as version 3."), buttons, calls.opened]).toEqual([true, ["Open Pantry"], [["pantry", "/apps/pantry"]]]);
  });
});
