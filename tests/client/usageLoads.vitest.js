import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Settings → Usage's This month and Internet today, when their read fails: each says so in its place, with Try again,
// never a placeholder left waiting for an answer that won't come. The routes are stand-ins that fail; the spending report
// and the month's table are stand-ins of their own.
vi.mock("../../src/components/mercbot/filesApi.js", async (importOriginal) => ({
  ...(await importOriginal()),
  internetApi: { today: async () => { throw Object.assign(new Error("Request failed with status 503."), { status: 503 }); } }
}));
vi.mock("../../src/components/mercbot/accountApi.js", async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, accountApi: { ...real.accountApi, usage: async () => { throw Object.assign(new Error("Request failed with status 503."), { status: 503 }); } } };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSpendingReport.vue", () => none);
vi.mock("../../src/components/account/settings/AccountSettingsUsageSection.vue", () => none);
const { default: MercbotInternetToday } = await import("../../src/components/mercbot/MercbotInternetToday.vue");
const { default: MercbotSettingsUsage } = await import("../../src/components/mercbot/MercbotSettingsUsage.vue");

async function failed(component) {
  const app = createSSRApp({ render: () => h(component, { onFailure: () => {} }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ async serverPrefetch() { if (this.$.type === component) await this.$.setupState.load(); } });
  return (await renderToString(app)).replaceAll("&#39;", "'");
}
/** Each tonal compact alert's words, through its Try again. */
const alerts = (html) => [...html.matchAll(/<div class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal[^"]*"[^>]*role="alert"[^>]*>([\s\S]*?Try again)/gu)]
  .map(([, inside]) => inside.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim());

describe("Settings → Usage when a read fails", () => {
  it("says Internet today couldn't be read, with Try again, in its place", async () => {
    const html = await failed(MercbotInternetToday);
    expect(html).not.toContain("mb-internet__loading");
    expect(alerts(html)).toEqual(["Today's internet use couldn't be read. Try again"]);
  });

  it("says this month's use couldn't be read, with Try again, in its place", async () => {
    const html = await failed(MercbotSettingsUsage);
    expect(html).not.toContain("mb-spend__loading");
    expect(alerts(html)[0]).toBe("This month's use couldn't be read. Try again");
  });
});
