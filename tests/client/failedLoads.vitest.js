import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// A settings section whose read failed says so where it would have been, in the server's words when it refused, with
// Try again: never a blank area that waits forever, nor the words of an empty list. Its read stands in (`api`).
const api = vi.hoisted(() => ({}));
vi.mock("../../src/components/mercbot/accountApi.js", async (original) => {
  const real = await original();
  return { ...real, accountApi: { ...real.accountApi, spending: (...args) => api.spending(...args) } };
});
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { homeTemplates: (...args) => api.homeTemplates(...args) } }));

const { default: MercbotSpendingReport } = await import("../../src/components/mercbot/MercbotSpendingReport.vue");
const { default: MercbotSettingsTemplates } = await import("../../src/components/mercbot/MercbotSettingsTemplates.vue");

/** The section's words once its read has failed, and the failures it handed the shell. */
async function failedSection(component, { settled, start = () => {} }) {
  const failures = [];
  const app = createSSRApp({ render: () => h(component, { onFailure: (error) => failures.push(error) }) });
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
  app.mixin({
    async serverPrefetch() {
      if (this.$.type !== component) return;
      start(this.$.setupState);
      await vi.waitFor(() => expect(settled(this.$.setupState)).toBe(true));
    }
  });
  const html = (await renderToString(app)).replaceAll("&#39;", "'");
  return { html, text: html.replace(/<[^>]*>/gu, " ").replace(/\s+/gu, " ").trim(), failures };
}
const ALERT = /class="v-alert[^"]*v-alert--density-compact[^"]*v-alert--variant-tonal/u;
const OFFLINE = Object.assign(new TypeError("Failed to fetch"), { status: 0 });
const refused = (message) => Object.assign(new Error(message), { status: 403 });

beforeEach(() => {
  for (const name of Object.keys(api)) delete api[name];
});

describe("Spending when its report didn't load", () => {
  const settled = (setup) => !setup.loading && Boolean(setup.loadProblem);

  it("says so in place with Try again, never a blank box", async () => {
    api.spending = async () => { throw OFFLINE; };
    const { html, text, failures } = await failedSection(MercbotSpendingReport, { settled });
    expect(html).toMatch(ALERT);
    expect(text).toContain("The spending report didn't load. Try again");
    expect([html.includes("mb-report__loading"), failures]).toEqual([false, []]);
  });

  it("says the server's refusal when it refused", async () => {
    api.spending = async () => { throw refused("Only the home's owners and admins see its spending."); };
    const { text } = await failedSection(MercbotSpendingReport, { settled });
    expect(text).toContain("Only the home's owners and admins see its spending. Try again");
  });
});

describe("Your home's templates when they didn't load", () => {
  const settled = (setup) => Boolean(setup.loadProblem);

  it("says so in place with Try again, not that there are none yet", async () => {
    api.homeTemplates = async () => { throw OFFLINE; };
    // Its read starts as it's mounted, which a page rendered on the server doesn't do: the test starts it.
    const { html, text, failures } = await failedSection(MercbotSettingsTemplates, { settled, start: (setup) => setup.load() });
    expect(html).toMatch(ALERT);
    expect(text).toContain("Your home's templates didn't load. Try again");
    expect([text.includes("None yet."), failures]).toEqual([false, []]);
  });
});
