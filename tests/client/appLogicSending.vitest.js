import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The Logic tab's "What it sends by itself" (D-137): a read of those settings that fails says so, with Try again, in
// place of the section quietly not being there; Try again reads them again. The app routes are stand-ins.
const server = vi.hoisted(() => ({ fails: 0, reads: 0 }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    scripts: async () => ({ scripts: [], rounds: [], canManage: true, connected: null, aiWork: [] }),
    sending: async () => {
      server.reads += 1;
      if (server.fails > 0) {
        server.fails -= 1;
        throw new Error("Request failed with status 503.");
      }
      return { sending: { notify: false, email: false, account: null, limit: 20 }, today: { notices: 0, emails: 0 }, mailboxes: [], canManage: true };
    }
  },
  errorText: (_error, fallback) => fallback
}));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSwitch.vue", () => ({ default: { render: () => null } }));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("what an app sends by itself", () => {
  it("says its settings couldn't load, and shows them after Try again", async () => {
    server.fails = 1;
    server.reads = 0;
    const logic = bareMount(AppLogic, { slug: "trips" });
    await settle();
    expect([logic.setup.sending, logic.setup.sendingProblem]).toEqual([null, "What it sends by itself couldn't load."]);
    await logic.setup.loadSending();
    expect([server.reads, logic.setup.sendingProblem, logic.setup.sending?.sending.notify]).toEqual([2, "", false]);
    logic.unmount();
  });
});

// The daily limit says what it limits (UX pass): notices and emails, each counted on its own (appSending.js), never
// "Each a day, at most".
describe("an app's daily sending limit", () => {
  it("is labelled with what it limits", async () => {
    const { createSSRApp, h } = await import("vue");
    const { renderToString } = await import("vue/server-renderer");
    const { createVuetify } = await import("vuetify");
    const { createMaterialVuetifyOptions } = await import("@jskit-ai/material-web/client");
    const { theme } = await import("../../src/theme/index.js");
    const app = createSSRApp({ render: () => h(AppLogic, { slug: "trips" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === AppLogic) {
          await this.$.setupState.loadSending();
          this.$.setupState.sending.sending.notify = true;
        }
      }
    });
    const html = await renderToString(app);
    expect(html).toContain("Daily limit, notices and emails each");
    expect(html).not.toContain("Each a day, at most");
  });
});
