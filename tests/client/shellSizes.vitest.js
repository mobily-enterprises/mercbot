import { computed, createSSRApp, defineComponent, h, unref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { afterEach, describe, expect, it } from "vitest";
import { theme } from "../../src/theme/index.js";
import AppNavigation from "../../src/components/apps/AppNavigation.vue";
import { useNavigationCompact } from "../../src/components/apps/useNavigationCompact.js";
import { computeShellGeometry } from "../../src/components/mercbot/shellGeometry.js";

// An app on show in the home's page (D-202) is a frame right of the sidebar, narrower than the window: under 600px the
// frame's own window is a compact one, so its navigation was Material 3's bottom bar, stacked over the home's bar of open
// apps (the owner's report, 7 Dec: a 627px window, the rail, and two bars at the foot). An app's navigation follows the
// window the person sees (D-168, amended 2026-12-07): in a frame of the home's page, the home's window.

const RouterLink = Object.assign(defineComponent({
  name: "RouterLink",
  props: { to: { type: Object, required: true }, replace: { type: Boolean, default: false }, custom: { type: Boolean, default: false } },
  setup: (props, { slots }) => () => (props.custom ? slots.default?.({ href: props.to.path, navigate: () => {} }) : h("a", { href: props.to.path }, slots.default?.()))
}), {
  useLink: ({ to }) => ({
    route: computed(() => ({ href: unref(to).path, query: {} })),
    navigate: () => {},
    isActive: computed(() => false),
    isExactActive: computed(() => false)
  })
});

// Contacts' shape: two everyday screens.
const DEFINITION = {
  home: "people",
  navigation: { items: [{ screen: "people", label: "People", icon: "person" }, { screen: "stages", label: "Stages", icon: "star" }] },
  screens: { people: { content: [] }, stages: { content: [] } }
};
const locationOf = (key) => ({ path: `/apps/contacts/${key}`, query: {} });

/**
 * A frame of the home's page (`?in=panel&on=layer`) whose home's window is `homeWidth` wide; `resize` widens or narrows
 * that window, the frame being resized with it, as a browser does.
 */
function framedIn(homeWidth) {
  const listeners = new Set();
  const home = { innerWidth: homeWidth };
  const view = {
    location: { search: "?in=panel&on=layer", origin: "https://mercbot.test" },
    parent: home,
    top: home,
    addEventListener: (type, listener) => type === "resize" && listeners.add(listener),
    removeEventListener: (type, listener) => listeners.delete(listener)
  };
  view.self = view;
  return {
    view,
    listening: () => listeners.size,
    resize(width) {
      home.innerWidth = width;
      for (const listener of listeners) listener();
    }
  };
}

/** HTML the component renders in a window `width` wide, the page's `window` being `view` while it renders. */
async function render(component, props, { width, view }) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.component("RouterLink", RouterLink);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  globalThis.window = view;
  try {
    return await renderToString(app);
  } finally {
    delete globalThis.window;
  }
}
const navigationKind = (html) => (html.includes('class="app-nav-bar"') ? "bar" : html.includes('class="app-nav-rail"') ? "rail" : "none");

afterEach(() => {
  delete globalThis.window;
});

describe("an app on show in the home's page", () => {
  it("draws the rail, never a bottom bar, at every home window from 600 to 1300px, the frame right of the sidebar", async () => {
    const narrow = [];
    const kinds = new Set();
    for (let width = 600; width <= 1300; width += 20) {
      const frame = width - computeShellGeometry({ viewportWidth: width, compact: false, sidebarWidth: 280, detailsOpen: false, detailsWidth: 320 }).sidebarWidth;
      if (frame < 600) narrow.push(width);
      kinds.add(navigationKind(await render(AppNavigation, { definition: DEFINITION, screen: "people", locationOf }, { width: frame, view: framedIn(width).view })));
    }
    expect(narrow, "the homes whose app frame is a compact window of its own").toEqual([600, 620, 640, 660, 680, 720, 740, 760, 780, 800, 820, 840, 860]);
    expect([...kinds]).toEqual(["rail"]);
  });

  it("keeps the bottom bar in a phone's home page, whose window is the frame's", async () => {
    const html = await render(AppNavigation, { definition: DEFINITION, screen: "people", locationOf }, { width: 390, view: framedIn(390).view });
    expect(navigationKind(html)).toBe("bar");
  });

  it("follows the home's window as it narrows to a phone's and widens again", async () => {
    const home = framedIn(627);
    let compact = null;
    const Probe = defineComponent({
      setup() {
        compact = useNavigationCompact();
        return () => h("i");
      }
    });
    const app = createSSRApp({ render: () => h(Probe) });
    app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: 539, clientHeight: 800 } }));
    globalThis.window = home.view;
    await renderToString(app);
    delete globalThis.window;
    const seen = [compact.value];
    home.resize(590);
    seen.push(compact.value);
    home.resize(700);
    seen.push(compact.value);
    expect(home.listening()).toBe(1);
    expect(seen).toEqual([false, true, false]);
  });
});
