import { createSSRApp, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { bareMount } from "./bareMount.js";

// A view's Open (D-202) puts it on its own screen, its icon in the bar. In the full-screen viewer (a chat's card, the
// Library, search) the viewer closes as it opens, so the view isn't left under it. The view's own surface is a stand-in.
const opens = vi.hoisted(() => []);
vi.mock("vue-router", () => ({ useRoute: () => ({ params: { workspaceSlug: "home" }, query: {} }), useRouter: () => ({ push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => (app) => opens.push(["opened", app.slug]) }));
vi.mock("../../src/components/apps/ViewSurface.vue", () => ({ default: { render: () => null } }));
const { default: ViewActions } = await import("../../src/components/apps/ViewActions.vue");
const { default: MercbotViewViewer } = await import("../../src/components/apps/MercbotViewViewer.vue");

const WEEKLY = { app: { slug: "weekly", name: "Weekly" }, bot: null };

describe("a view's Open", () => {
  it("opens the view in the bar, then says it has", () => {
    opens.length = 0;
    const actions = bareMount(ViewActions, { loaded: WEEKLY, onOpened: () => opens.push(["told"]) });
    actions.setup.open();
    expect(opens).toEqual([["opened", "weekly"], ["told"]]);
    actions.unmount();
  });

  it("in the viewer, closes the viewer", async () => {
    opens.length = 0;
    const app = createSSRApp({ render: () => h(MercbotViewViewer, { slug: "weekly", title: "Weekly", onClose: () => opens.push(["closed"]) }) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: true }));
    app.mixin({
      serverPrefetch() {
        // The view has loaded in the viewer, and its Open is pressed.
        if (this.$.type === MercbotViewViewer) this.$.setupState.loaded = WEEKLY;
        if (this.$.type === ViewActions) this.$.setupState.open();
      }
    });
    await renderToString(app);
    expect(opens).toEqual([["opened", "weekly"], ["closed"]]);
  });
});
