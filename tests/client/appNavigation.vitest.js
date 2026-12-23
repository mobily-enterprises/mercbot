import { computed, createSSRApp, defineComponent, h, reactive, unref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { createMemoryHistory, createRouter } from "vue-router";
import { theme } from "../../src/theme/index.js";
import { APP_SCREEN_KEY } from "../../src/components/apps/screenKeys.js";
import AppNavigation from "../../src/components/apps/AppNavigation.vue";
import AppSettingsPage from "../../src/components/apps/AppSettingsPage.vue";
import AppMoreMenu from "../../src/components/apps/AppMoreMenu.vue";
import AppDialog from "../../src/components/apps/AppDialog.vue";
import { listPaneOf, platformEntries } from "../../src/components/apps/appPanes.js";
import { SETTINGS, belowTop, destinationOf, returnsToTop, sameScreenStep, screenAt } from "../../src/components/apps/appNavigation.js";

// An app's navigation is the platform's, chosen by the window (D-168): Material 3's navigation bar on a phone, on the
// main screens only, and its navigation rail wider, with the app's Settings page as the rail's last destination.
// On the server Vuetify's overlays render nothing: a menu here renders its activator and its list in place, and a
// dialog its content, with where it is attached.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return { VMenu: define({ name: "VMenu", setup: (_props, { slots }) => () => render("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent: define, h: render } = await import("vue");
  return {
    VDialog: define({
      name: "VDialog",
      props: { attach: { type: [String, Boolean, Object], default: undefined }, fullscreen: { type: Boolean, default: false } },
      setup: (props, { slots }) => () => render("div", { class: "v-dialog", "data-attach": props.attach === undefined ? "none" : String(props.attach) }, slots.default?.())
    })
  };
});

// The router's link, as the app's router registers it: a destination's address and its move, and Vuetify's links'.
// Each link notes the move it makes when followed: vue-router's replaces the page on show when told to, else pushes one.
const linkMoves = [];
const RouterLink = Object.assign(defineComponent({
  name: "RouterLink",
  props: { to: { type: Object, required: true }, replace: { type: Boolean, default: false }, custom: { type: Boolean, default: false } },
  setup: (props, { slots }) => {
    linkMoves.push([props.replace ? "replace" : "push", props.to.path]);
    return () => (props.custom ? slots.default?.({ href: props.to.path, navigate: () => {} }) : h("a", { href: props.to.path }, slots.default?.()));
  }
}), {
  useLink: ({ to }) => ({
    route: computed(() => ({ href: unref(to).path, query: {} })),
    navigate: () => {},
    isActive: computed(() => false),
    isExactActive: computed(() => false)
  })
});

// Shopping's shape: two everyday screens, two Settings screens, an item's page under Items and a page nothing names.
const DEFINITION = {
  home: "list",
  navigation: {
    items: [
      { screen: "list", label: "List", icon: "check" },
      { screen: "run", label: "Shop run", icon: "cart" },
      { screen: "items", label: "Items", icon: "star", settings: true },
      { screen: "shops", label: "Shops", icon: "cart", settings: true }
    ]
  },
  screens: {
    list: { content: [] },
    run: { content: [] },
    items: { content: [] },
    shops: { content: [] },
    item: { params: { id: { type: "string" } }, parent: "items", content: [] },
    wanted: { params: { id: { type: "string" } }, content: [] }
  }
};
const locationOf = (key) => ({ path: `/apps/shop/${key}`, query: {} });

async function render(component, props, { width = 1280, provide = {} } = {}) {
  const app = createSSRApp({ render: () => h(component, props) });
  app.component("RouterLink", RouterLink);
  for (const [key, value] of Object.entries(provide)) app.provide(key, value);
  app.use(createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } }));
  return renderToString(app);
}
const text = (html) => html.replace(/<!--.*?-->/gsu, "").replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ").trim();
/** The destinations a navigation draws: each one's label, address and whether it is the current one. */
const destinations = (html) => [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gu)]
  .filter(([, attributes]) => attributes.includes("app-nav-destination"))
  .map(([, attributes, inside]) => ({
    label: text(inside),
    to: /href="([^"]*)"/u.exec(attributes)?.[1],
    current: attributes.includes('aria-current="page"'),
    indicated: attributes.includes("app-nav-destination--active")
  }));
const navigation = (screen, { width, trail = [] } = {}) => render(AppNavigation, { definition: DEFINITION, screen, trail, locationOf }, { width });

describe("an app's navigation, chosen by the window", () => {
  it("is a navigation bar at the bottom of a phone, the current screen's destination in its active indicator", async () => {
    const html = await navigation("run", { width: 390 });
    expect(html).toContain('class="app-nav-bar"');
    expect(html).not.toContain("app-nav-rail");
    expect(destinations(html)).toEqual([
      { label: "List", to: "/apps/shop/list", current: false, indicated: false },
      { label: "Shop run", to: "/apps/shop/run", current: true, indicated: true }
    ]);
  });

  it("is a navigation rail wider, a tablet's too, ending with Settings pinned to its foot", async () => {
    for (const width of [800, 1280]) {
      const html = await navigation("list", { width });
      expect(html).toContain('class="app-nav-rail"');
      expect(html).not.toContain("app-nav-bar");
      expect(destinations(html)).toEqual([
        { label: "List", to: "/apps/shop/list", current: true, indicated: true },
        { label: "Shop run", to: "/apps/shop/run", current: false, indicated: false },
        { label: "Settings", to: "/apps/shop/settings", current: false, indicated: false }
      ]);
      expect(/class="app-nav-rail__foot"[^>]*>(?:\s|<!--[^>]*-->)*<a\b[^>]*>[\s\S]*?Settings/u.test(html)).toBe(true);
    }
  });
});

describe("where the person is, on the rail", () => {
  it("is Settings on the Settings page, on a Settings screen and on a screen below one", async () => {
    for (const screen of [SETTINGS, "items", "item"]) {
      const current = destinations(await navigation(screen, { width: 1280 })).filter((destination) => destination.current);
      expect(current.map((destination) => destination.label), screen).toEqual(["Settings"]);
    }
  });

  it("below the top level, is the main screen or Settings it was reached from, else none", () => {
    expect(destinationOf(DEFINITION, "wanted", ["list", "run"])).toBe("run");
    expect(destinationOf(DEFINITION, "item", ["run"])).toBe("run");
    expect(destinationOf(DEFINITION, "wanted", ["items"])).toBe(SETTINGS);
    // An older step from another app, or none, says nothing; a screen with no parent then belongs nowhere.
    expect(destinationOf(DEFINITION, "wanted", ["list", null])).toBe(null);
    expect(destinationOf(DEFINITION, "wanted", [])).toBe(null);
  });

  // Staff records' private details are opened from Private and their Save goes back there: opened afresh (no trail),
  // the rail still says Private, and a wide window shows Private's list beside them.
  it("on Staff's private details opened afresh, is Private, its list beside them on a wide window", async () => {
    const { readFile } = await import("node:fs/promises");
    const { expandApp } = await import("../../packages/apps/src/shared/library.js");
    const template = JSON.parse(await readFile(new URL("../../packages/apps/templates/staff.json", import.meta.url), "utf8"));
    const definition = expandApp(template.definition, []);
    expect(destinationOf(definition, "private_details", [])).toBe("private");
    expect(listPaneOf(definition, "private_details", { expanded: true })).toBe("private");
  });
});

// The app's navigation moves in place (D-168): a destination takes the page on show's place, so they never stack.
describe("an app's navigation, followed", () => {
  it("takes the place of the page on show, in the rail and on its Settings", async () => {
    linkMoves.length = 0;
    await navigation("run", { width: 1280 });
    expect(linkMoves).toEqual([["replace", "/apps/shop/list"], ["replace", "/apps/shop/run"], ["replace", "/apps/shop/settings"]]);
  });
});

describe("the bottom bar on a phone", () => {
  it("shows only on the main screens: Settings, its screens and the screens below have the bar's Up instead", async () => {
    for (const screen of [SETTINGS, "items", "item", "wanted"]) {
      expect(belowTop(DEFINITION, screen), screen).toBe(true);
      expect(await navigation(screen, { width: 390 }), screen).not.toContain("app-nav-bar");
    }
    expect(belowTop(DEFINITION, "run")).toBe(false);
  });
});

describe("the app's Settings page", () => {
  it("lists the Settings screens as list items, each its icon, its label and a chevron, opening its screen", async () => {
    const items = DEFINITION.navigation.items.filter((item) => item.settings);
    const html = await render(AppSettingsPage, { items, locationOf });
    const rows = [...html.matchAll(/<a\b[^>]*class="[^"]*v-list-item[^"]*"[^>]*>[\s\S]*?<\/a>/gu)].map(([row]) => row);
    expect(rows.map((row) => text(row))).toEqual(["Items", "Shops"]);
    for (const row of rows) {
      expect(row.match(/class="[^"]*v-list-item__prepend/gu), "its icon").toHaveLength(1);
      expect(row.match(/class="[^"]*v-list-item__append/gu), "its chevron").toHaveLength(1);
    }
  });

  // On the screen's keyline, as every app list is (its icons started 16px past it at 1400, its rows 1376px wide), and at
  // a reading width: the list reaches into the screen's margin and stops at 720px.
  it("reaches into the screen's margin, so its icons start on the keyline, and stops at 720px", async () => {
    const { readFile } = await import("node:fs/promises");
    const source = await readFile(new URL("../../src/components/apps/AppSettingsPage.vue", import.meta.url), "utf8");
    expect(/\.app-settings-page \{([^}]*)\}/u.exec(source)?.[1].replace(/\s+/gu, " ").trim()).toBe("padding: 0; margin-inline: -16px; max-width: 720px;");
  });
});

describe("the phone's More menu", () => {
  it("has one Settings entry, opening the Settings page, and none for each Settings screen", async () => {
    const html = await render(AppMoreMenu, { groups: platformEntries({ settings: locationOf(SETTINGS), pointing: false }) }, { width: 390 });
    const entries = [...html.matchAll(/<(?:a|div)\b[^>]*class="[^"]*v-list-item(?:\s|")[^>]*>[\s\S]*?v-list-item-title[^>]*>([^<]*)</gu)].map(([, label]) => label.trim());
    expect(entries).toEqual(["Settings", "Ask the Builder", "Point and ask", "App details"]);
    expect(html).toContain('href="/apps/shop/settings"');
  });
});

// A dialog opened inside the app's area, whose CSS fence (`contain: paint`) holds its fixed overlay, was centred on the
// whole area and opened below the window on a long screen: it opens over the page, as Vuetify puts it.
describe("an app's dialog", () => {
  it("isn't attached in the app's area", async () => {
    const runtime = reactive({ dialogs: { "dialog:edit": true }, evaluate: (value) => value });
    const node = { type: "dialog", key: "edit", title: "Edit shop", content: [] };
    const html = await render(AppDialog, { node, path: "content/0" }, { provide: { [APP_SCREEN_KEY]: runtime, appArea: computed(() => '[data-app-style="1"]') } });
    expect(html).toContain('data-attach="none"');
  });
});

describe("a button's go back to where the person came from", () => {
  // The router's own resolve, as the frame's router resolves the trail's addresses and the screens' locations.
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: "/:rest(.*)*", component: { render: () => null } }] });
  const resolve = (location) => router.resolve(location);
  const base = "/w/home/apps/study";
  it("leaves the screen when it goes to the trail's last page (a quiz's Finish to its lesson), so Up goes on to the unit", () => {
    expect(returnsToTop({ path: `${base}/lesson/7` }, { path: `${base}/lesson/7`, query: {} }, resolve)).toBe(true);
  });
  it("leaves the screen when it goes to the trail's last page with the same params past the first (Learn to program's lesson)", () => {
    expect(returnsToTop({ path: `${base}/lesson/7?mine=3` }, { path: `${base}/lesson/7`, query: { mine: "3" } }, resolve)).toBe(true);
  });
  it("leaves the screen when it goes to the trail's last page of a draft preview, or of an app kept open in a chat", () => {
    expect(returnsToTop({ path: `${base}/lesson/7?version=draft` }, { path: `${base}/lesson/7`, query: { version: "draft" } }, resolve)).toBe(true);
    expect(returnsToTop({ path: `${base}/lesson/7?in=chat&on=c1` }, { path: `${base}/lesson/7`, query: {} }, resolve)).toBe(true);
  });
  it("opens a page of its own when it goes to another lesson, a screen further back, or the trail's last screen with other params", () => {
    expect(returnsToTop({ path: `${base}/lesson/7` }, { path: `${base}/lesson/8`, query: {} }, resolve)).toBe(false);
    expect(returnsToTop({ path: `${base}/lesson/7` }, { path: `${base}/unit/3`, query: {} }, resolve)).toBe(false);
    expect(returnsToTop({ path: `${base}/lesson/7?mine=3` }, { path: `${base}/lesson/7`, query: { mine: "4" } }, resolve)).toBe(false);
  });
  it("opens a page of its own with no trail (a screen opened from a link)", () => {
    expect(returnsToTop(undefined, { path: `${base}/lesson/7`, query: {} }, resolve)).toBe(false);
  });
});

describe("a button's go through the screen on show", () => {
  it("takes the open entry's place on the same screen (a quiz's next question), and opens a page anywhere else", () => {
    expect(sameScreenStep("quiz", "quiz")).toBe(true);
    expect(sameScreenStep("lesson", "quiz")).toBe(false);
    expect(sameScreenStep("", "quiz")).toBe(false);
  });
});

describe("the screen an address shows", () => {
  const base = "/w/h/apps/a";
  it("is the first step after the app's address, decoded, its first screen's at the app's own, and none outside it", () => {
    expect([screenAt(`${base}/my%20lessons/7?x=1`, base), screenAt(base, base), screenAt("/w/h/apps/b/lesson", base)]).toEqual(["my lessons", "", null]);
  });
  it("names the raw step when it can't be decoded, so it is no screen of the app rather than a thrown error", () => {
    expect(screenAt(`${base}/%E0%A4`, base)).toBe("%E0%A4");
  });
});
