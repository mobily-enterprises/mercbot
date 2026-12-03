import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";

// Behind an app (Details): its versions come a page at a time, with Older versions. A page that didn't load says so
// above the tabs, and a later page that does load takes that alert away. The apps routes are stand-ins.
const api = vi.hoisted(() => ({ older: [], first: [], pins: ["9"], setPins: [] }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/AppLogic.vue", () => ({ default: { name: "AppLogic", render: () => null } }));
vi.mock("../../src/components/apps/AppsActivity.vue", () => ({ default: { name: "AppsActivity", render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    versions: async (_slug, after) => (after ? api.older.shift()() : (api.first.shift() || (async () => ({ versions: [{ id: "3", number: 3 }], more: true })))()),
    tables: async () => ({ tables: [] }),
    list: async () => ({ apps: [], pins: api.pins }),
    setPins: async (ids) => {
      api.setPins.push(ids);
      return { pins: ids };
    }
  }
}));
const { default: AppDetailsPanel } = await import("../../src/components/apps/AppDetailsPanel.vue");

const loaded = { app: { id: "1", slug: "orders", name: "Orders" }, definition: { screens: {} }, version: { number: 3 } };

describe("an app's older versions", () => {
  it("takes away the alert of a page that didn't load once a later one does", async () => {
    api.older = [
      async () => { throw new Error("The versions couldn't be read."); },
      async () => ({ versions: [{ id: "2", number: 2 }], more: false })
    ];
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded, home: "casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const seen = [];
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== AppDetailsPanel) return;
        const setup = this.$.setupState;
        // The first page of versions, which the panel reads as it opens.
        await vi.waitFor(() => expect(setup.versions.map((version) => version.id)).toEqual(["3"]));
        await setup.olderVersions();
        seen.push(setup.problem);
        await setup.olderVersions();
        seen.push(setup.problem);
      }
    });
    const html = await renderToString(app);
    expect(seen).toEqual(["The versions couldn't be read.", ""]);
    expect(html).not.toContain("couldn&#39;t be read");
  });
});

describe("an app's look", () => {
  const rendered = (canManage) => {
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded: { ...loaded, canManage }, home: "casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    return renderToString(app);
  };

  it("is changed by the home's owners and admins, and a member is told who can, as the server says", async () => {
    const owner = await rendered(true);
    expect(owner).toContain("Save look");
    expect(owner).not.toContain("An owner or admin of the home can change its look.");
    const member = await rendered(false);
    expect(member).not.toContain("Save look");
    expect(member).toContain("An owner or admin of the home can change its look.");
  });
});

describe("an app's details that couldn't load", () => {
  it("says so with Try again, which reads them again", async () => {
    api.first = [async () => { throw Object.assign(new Error("Request failed with status 502."), { status: 502 }); }];
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded, home: "casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    const seen = [];
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== AppDetailsPanel) return;
        const setup = this.$.setupState;
        await vi.waitFor(() => expect(setup.problem).not.toBe(""));
        seen.push([setup.problem, Boolean(setup.retry)]);
        await setup.tryAgain();
        seen.push([setup.problem, setup.versions.map((version) => version.id)]);
      }
    });
    await renderToString(app);
    expect(seen).toEqual([["Request failed with status 502.", true], ["", ["3"]]]);
  });

  it("shows Try again beside what didn't load", async () => {
    api.first = [async () => { throw Object.assign(new Error("Details couldn't load."), { status: 502 }); }];
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded, home: "casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === AppDetailsPanel) await vi.waitFor(() => expect(this.$.setupState.problem).not.toBe(""));
      }
    });
    const html = await renderToString(app);
    expect(html).toMatch(/data-testid="app-details-problem"[\s\S]*Details couldn&#39;t load\.[\s\S]*Try again/u);
  });

  it("shows its versions' shape while they load, never an empty tab", async () => {
    api.first = [() => new Promise(() => {})];
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded, home: "casa" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      serverPrefetch() {
        if (this.$.type === AppDetailsPanel) this.$.setupState.tab = "versions";
      }
    });
    const html = await renderToString(app);
    expect(html).toContain("v-skeleton-loader");
  });
});


// Pinning from the app itself (UX pass): its details offer Pin to sidebar, as BotApp Center's tile menu does, and say so.
describe("pinning an app from its details", () => {
  it("pins it to the sidebar after the person's other pins, and says so", async () => {
    vi.stubGlobal("window", { dispatchEvent: () => true });
    const said = [];
    const app = createSSRApp({ render: () => h(AppDetailsPanel, { loaded, home: "casa", onSaid: (message) => said.push(message) }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    let setupState = null;
    app.mixin({
      async serverPrefetch() {
        if (this.$.type !== AppDetailsPanel) return;
        setupState = this.$.setupState;
        await vi.waitFor(() => expect(setupState.pins).toEqual(["9"]));
      }
    });
    try {
      const html = await renderToString(app);
      expect(html).toContain("Pin to sidebar");
      await setupState.togglePin();
      expect([api.setPins, said]).toEqual([[["9", "1"]], ["Orders is pinned to the sidebar."]]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
