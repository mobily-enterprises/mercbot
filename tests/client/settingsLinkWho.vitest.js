import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Settings → Mercbot account offers Link only to whoever runs this copy, as the server says (canLink): anyone else reads
// who can, and gets no form the server would refuse. The link route is a stand-in.
const hub = vi.hoisted(() => ({ canLink: true }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: { status: async () => ({ hubUrl: "https://hub.example", linked: false, pending: false, canLink: hub.canLink }) }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

async function rendered(canLink) {
  hub.canLink = canLink;
  const app = createSSRApp({ render: () => h(MercbotSettingsLink) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type === MercbotSettingsLink) await this.$.setupState.load();
    }
  });
  return (await renderToString(app)).replaceAll("&#39;", "'");
}

describe("linking this copy to a hub", () => {
  it("is offered to whoever runs this copy, and anyone else is told who can", async () => {
    const runner = await rendered(true);
    expect(runner).toContain("Name for this copy");
    expect(runner).not.toContain("Whoever runs this copy can link it.");
    const other = await rendered(false);
    expect(other).not.toContain("Name for this copy");
    expect(other).toContain("Whoever runs this copy can link it.");
  });
});
