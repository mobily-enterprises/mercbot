import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// Settings → Mercbot account (D-31) as it loads and fails: while the copy's link is read, the section holds the shape of
// its card; a read that failed says so in its place, with Try again, never a blank section; and a Link or Unlink the
// server refused says its own sentence, one that failed on the way Mercbot's. The link routes are stand-ins: `status`
// is what reading the link gives (a promise), `refusal` what Link and Unlink throw.
const hub = vi.hoisted(() => ({ status: null, refusal: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  bridgeApi: {
    status: () => hub.status,
    link: async () => { throw hub.refusal; },
    unlink: async () => { throw hub.refusal; }
  }
}));
const { default: MercbotSettingsLink } = await import("../../src/components/mercbot/MercbotSettingsLink.vue");

const STATUS = { linked: true, canUnlink: true, name: "Rossi home", hubUrl: "https://hub.example" };
async function shown(status) {
  hub.status = status;
  const app = createSSRApp({ render: () => h(MercbotSettingsLink, { onFailure: () => {} }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ async serverPrefetch() { if (this.$.type === MercbotSettingsLink) await this.$.setupState.load(); } });
  return (await renderToString(app)).replaceAll("&#39;", "'");
}
const text = (html) => html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim();
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => vi.unstubAllGlobals());

describe("Settings → Mercbot account, loading and failing", () => {
  it("holds the shape of its card while the link is read", async () => {
    hub.status = new Promise(() => {});
    const app = createSSRApp({ render: () => h(MercbotSettingsLink) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const html = await renderToString(app);
    expect(html).toContain("v-skeleton-loader");
    expect(text(html)).toBe("This copy of Mercbot");
  });

  it("says the link couldn't be read, with Try again, in the section's place", async () => {
    const html = await shown(Promise.reject(Object.assign(new Error("Request failed with status 503."), { status: 503 })));
    expect(html).toMatch(/<div class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal[^"]*"[^>]*role="alert"/u);
    expect(text(html)).toBe("This copy of Mercbot This copy's link couldn't be read. Try again");
  });

  it("says the server's refusal of an Unlink", async () => {
    hub.status = Promise.resolve(STATUS);
    hub.refusal = Object.assign(new Error("Only the person who linked this copy, or an owner or admin of their home, can unlink it."), { status: 403, code: "bridge_unlink_forbidden" });
    const page = bareMount(MercbotSettingsLink);
    await settled();
    await page.setup.unlink();
    expect(page.setup.problem).toBe("Only the person who linked this copy, or an owner or admin of their home, can unlink it.");
    page.unmount();
  });

  it("says a Link didn't start when it failed on the way", async () => {
    hub.status = Promise.resolve({ linked: false, canLink: true, hubUrl: "https://hub.example" });
    hub.refusal = Object.assign(new Error("Failed to fetch"), { status: 0 });
    vi.stubGlobal("window", { open: () => ({ close() {} }) });
    const page = bareMount(MercbotSettingsLink);
    await settled();
    await page.setup.link();
    expect(page.setup.problem).toBe("The link didn't start. Try again.");
    page.unmount();
  });
});
