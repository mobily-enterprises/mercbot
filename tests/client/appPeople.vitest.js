import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Who the person is at an app connected with the home's credentials (D-93), as Connect apps shows it: while it's read,
// the place holds the shape of its line; read, it says who they are; refused, it says the server's own sentence, and on
// a failure on the way Mercbot's, each with Try again in place of the line that never came. The app's routes are
// stand-ins: `answer` is what reading who the person is gives (a promise), `refusal` what it throws.
const read = vi.hoisted(() => ({ answer: null, refusal: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({
  pluginsApi: {
    appPerson: () => (read.refusal ? Promise.reject(read.refusal) : read.answer),
    appPeople: async () => ({ people: [] })
  }
}));
const { default: MercbotAppPeople } = await import("../../src/components/mercbot/MercbotAppPeople.vue");

const PLUGIN = { id: "p1", name: "Basecamp" };
async function shown({ answer = new Promise(() => {}), refusal = null } = {}) {
  Object.assign(read, { answer, refusal });
  const app = createSSRApp({ render: () => h(MercbotAppPeople, { plugin: PLUGIN, account: { id: "a1", label: "Work" } }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({ async serverPrefetch() { if (this.$.type === MercbotAppPeople) await this.$.setupState.load().catch(() => {}); } });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  return { html, text: html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim() };
}

describe("who you are in a connected app", () => {
  it("holds the line's shape while it's read, saying nothing yet", async () => {
    const pending = new Promise(() => {});
    const app = createSSRApp({ render: () => h(MercbotAppPeople, { plugin: PLUGIN, account: { id: "a1", label: "Work" } }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    Object.assign(read, { answer: pending, refusal: null });
    const html = await renderToString(app);
    expect(html).toContain("v-skeleton-loader");
    expect(html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim()).toBe("Who you are in Basecamp");
  });

  it("says the server's refusal, with Try again, in place of the line", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Basecamp refused the home's credentials. Connect it again in Connect apps."), { status: 409, code: "integrations_credentials_refused" }) });
    expect(text).toBe("Who you are in Basecamp Basecamp refused the home's credentials. Connect it again in Connect apps. Try again");
  });

  it("says it couldn't read who you are, with Try again, when the request failed on the way", async () => {
    const { text } = await shown({ refusal: Object.assign(new Error("Failed to fetch"), { status: 0 }) });
    expect(text).toBe("Who you are in Basecamp Couldn't read who you are in Basecamp. Try again");
  });
});
