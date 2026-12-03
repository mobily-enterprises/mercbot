import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// The Logic tab of an app's details (D-35): a script switched on or off that the server refuses says why through the
// frame's snackbar ("failed") and keeps the scripts on show, never an alert in their place; scripts that couldn't load
// say so with Try again, which reads them again. The app routes are stand-ins.
const server = vi.hoisted(() => ({ scriptFails: 0, reads: 0, refuse: null }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    scripts: async () => {
      server.reads += 1;
      if (server.scriptFails > 0) {
        server.scriptFails -= 1;
        throw new Error("Request failed with status 503.");
      }
      return { scripts: [{ key: "rank", summary: "Ranks the players", kind: "function", enabled: true, runs: [], tests: [], settings: {} }], canManage: true, connected: null, aiWork: [] };
    },
    sending: async () => ({ sending: { notify: false, email: false, account: null, limit: 20 }, today: { notices: 0, emails: 0 }, mailboxes: [], canManage: true }),
    setScriptEnabled: async () => {
      throw server.refuse;
    }
  },
  errorText: (error, fallback) => error?.message || fallback
}));
vi.mock("@jskit-ai/http-web/client/components/SelectField", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/mercbot/MercbotSwitch.vue", () => ({ default: { render: () => null } }));
const { default: AppLogic } = await import("../../src/components/apps/AppLogic.vue");
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("an app's scripts", () => {
  it("say why a switch was refused through the snackbar and stay on show", async () => {
    server.refuse = Object.assign(new Error("Only the home's owners and admins can turn a script off."), { status: 403 });
    const failed = [];
    const logic = bareMount(AppLogic, { slug: "trips", onFailed: (message) => failed.push(message) });
    await settle();
    await logic.setup.toggle(logic.setup.scripts[0]);
    expect(failed).toEqual(["Only the home's owners and admins can turn a script off."]);
    expect([logic.setup.problem, logic.setup.scripts.map((script) => [script.key, script.enabled])]).toEqual(["", [["rank", true]]]);
    logic.unmount();
  });

  it("that couldn't load say so, and show after Try again", async () => {
    server.scriptFails = 1;
    server.reads = 0;
    const logic = bareMount(AppLogic, { slug: "trips" });
    await settle();
    expect([logic.setup.scripts, logic.setup.problem]).toEqual([null, "Request failed with status 503."]);
    await logic.setup.load();
    expect([server.reads, logic.setup.problem, logic.setup.scripts.length]).toEqual([2, "", 1]);
    logic.unmount();
  });

  it("that couldn't load show Try again beside the reason", async () => {
    server.scriptFails = 1;
    const app = createSSRApp({ render: () => h(AppLogic, { slug: "trips" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === AppLogic) await this.$.setupState.load();
      }
    });
    const html = await renderToString(app);
    expect(html).toMatch(/Request failed with status 503\.[\s\S]*Try again/u);
  });
});
