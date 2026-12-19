import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";
import { promiseSteps } from "./settle.js";

// A view on its card or in its viewer (D-55): one that isn't there any more (404: retired, D-62) says so; one whose read
// failed (the server, the connection) says it couldn't load, with Try again, never that it was retired. The view's
// route is a stand-in answering what the test says.
const calls = vi.hoisted(() => ({ answers: [], parts: [] }));
vi.mock("../../src/components/apps/AppTheme.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/AppViewBody.vue", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({
  appsApi: {
    get: async () => calls.answers.shift()(),
    viewPart: async (slug, options) => {
      calls.parts.push([slug, options]);
      return { app: { id: "v1", slug, name: "Deals" }, screen: { content: [] }, tables: [], style: "", theme: { color: "#336699" } };
    }
  }
}));

const { default: ViewSurface } = await import("../../src/components/apps/ViewSurface.vue");
const failing = (status) => () => Promise.reject(Object.assign(new Error("No"), { status }));
const VIEW = { app: { id: "v1", slug: "deals", name: "Deals" }, version: { id: "1" }, definition: { screens: { main: { content: [] } } }, tables: [] };

describe("a view's surface whose read didn't answer", () => {
  it("says a view that isn't there was retired", async () => {
    calls.answers = [failing(404)];
    const heard = [];
    const surface = bareMount(ViewSurface, { slug: "deals", onMissing: () => heard.push("missing") });
    await promiseSteps();
    expect(heard).toEqual(["missing"]);
    surface.unmount();
  });

  it("says a read that failed couldn't load, and shows the view once Try again reads it", async () => {
    calls.answers = [failing(500), async () => VIEW];
    const heard = [];
    const surface = bareMount(ViewSurface, { slug: "deals", onMissing: () => heard.push("missing"), onLoaded: () => heard.push("loaded") });
    await promiseSteps();
    expect(heard).toEqual([]);
    expect(surface.setup.failed).toBe("This view couldn't load. Something went wrong on Mercbot's side. Try again.");
    await surface.setup.load();
    expect(surface.setup.failed).toBe("");
    expect(heard).toEqual(["loaded"]);
    surface.unmount();
  });
});

describe("a view in its viewer whose read failed", () => {
  it("offers Try again beside what it says", async () => {
    calls.answers = [failing(503)];
    const app = createSSRApp({ render: () => h(ViewSurface, { slug: "deals" }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      async serverPrefetch() {
        if (this.$.type === ViewSurface) await this.$.setupState.load();
      }
    });
    const html = await renderToString(app);
    expect(html).toContain("This view couldn&#39;t load.");
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*Try again(?:(?!<\/button>)[\s\S])*<\/button>/u);
  });
});

// A view's cards in a chat (D-55) draw its part in its look: they read that alone, not the app's whole page, and its
// cards on the page share one read; once none shows it, the next card reads it again.
describe("a view's cards", () => {
  it("read the view's part and look once between them, and again once none holds it", async () => {
    calls.parts = [];
    const heard = [];
    const cards = [1, 2, 3].map(() => bareMount(ViewSurface, { slug: "deals", card: true, onLoaded: (loaded) => heard.push(loaded) }));
    await promiseSteps();
    expect(calls.parts).toEqual([["deals", { look: true }]]);
    expect(heard.map((loaded) => [loaded.app.name, loaded.theme.color, loaded.definition.screens.main.content])).toEqual(Array(3).fill(["Deals", "#336699", []]));
    cards.forEach((card) => card.unmount());
    const later = bareMount(ViewSurface, { slug: "deals", card: true });
    await promiseSteps();
    expect(calls.parts).toEqual([["deals", { look: true }], ["deals", { look: true }]]);
    later.unmount();
  });
});
