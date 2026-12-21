import { createSSRApp, h, inject, reactive } from "vue";
import { renderToString } from "vue/server-renderer";
import { createVuetify } from "vuetify";
import { createMaterialVuetifyOptions } from "@jskit-ai/material-web/client";
import { describe, expect, it, vi } from "vitest";
import { theme } from "../../src/theme/index.js";
import { rendered } from "./ssrRendered.js";
import { promiseSteps } from "./settle.js";
import { stubGlobalForFile } from "./fileGlobals.js";

// Material 3's canonical layouts in an app's frame (D-170): on an expanded window a screen opened from a list shows
// beside that list, its item selected, and Up closes it; a screen's supporting content sits in a pane on its right, and
// under it on a phone; the screen's actions are in its top app bar; every app snackbar sits above the navigation bar and
// the FAB. The frame's collaborators are stand-ins; each part is drawn as a marker naming its place, and a list's marker
// says which of its records the pane says is the one shown beside it.
stubGlobalForFile("window", { history: { state: null }, localStorage: { getItem: () => null, setItem: () => {} } });
const caught = vi.hoisted(() => ({ route: null, update: null, pushed: [] }));
vi.mock("vue-router", () => ({
  useRoute: () => caught.route,
  useRouter: () => ({ replace: (to) => caught.pushed.push(["replace", to]), push: (to) => caught.pushed.push(["push", to]), afterEach: () => () => {}, options: { history: { listen: () => () => {} } } }),
  onBeforeRouteLeave: () => {},
  onBeforeRouteUpdate: (guard) => {
    caught.update = guard;
  }
}));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: "Back to Apps", leave: () => {} }) }));
vi.mock("../../src/components/apps/useLiveData.js", () => ({ useLiveData: () => ({ catchUp: () => {} }) }));
vi.mock("../../src/components/apps/useAppStyle.js", () => ({ useAppStyle: () => {} }));
vi.mock("../../src/components/apps/scriptFunctions.js", () => ({ browserFunctions: async () => null }));
vi.mock("../../src/components/apps/askInChat.js", () => ({ askBuilder: async () => {} }));
for (const part of ["AppDetailsPanel", "ViewActions", "AppNavigation"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
// The app's own look wraps the frame's bar and screens.
vi.doMock("../../src/components/apps/AppTheme.vue", () => ({ default: { setup: (_props, { slots }) => () => h("div", { class: "app-theme" }, slots.default?.()) } }));
vi.doMock("../../src/components/apps/AppNode.vue", async () => {
  const { APP_PANE_KEY, NO_APP_PANE } = await import("../../src/components/apps/appPanes.js");
  const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
  return {
    default: {
      props: { node: Object, path: String },
      setup(props) {
        const pane = inject(APP_PANE_KEY, NO_APP_PANE);
        const runtime = inject(APP_SCREEN_KEY);
        return () => {
          const rows = props.node.type === "list" ? runtime.data[props.node.rows.slice("=data.".length)] || [] : [];
          const selected = rows.filter((record) => pane.selected(props.node, record)).map((record) => record.id);
          return h("div", { class: "part", "data-part": `${runtime.screenKey}:${props.path}`, "data-selected": selected.join(",") });
        };
      }
    }
  };
});
// On the server Vuetify's overlays render nothing: a menu here renders its activator and its list in place, and a
// snackbar its content with its style.
vi.mock("vuetify/components/VMenu", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VMenu: defineComponent({ name: "VMenu", setup: (_props, { slots }) => () => render("div", { class: "v-menu" }, [slots.activator?.({ props: {} }), slots.default?.()]) }) };
});
// The chat and the details are drawers of a Vuetify layout the app's page has; here, closed, they draw nothing.
vi.mock("vuetify/components/VNavigationDrawer", async () => {
  const { defineComponent } = await import("vue");
  return { VNavigationDrawer: defineComponent({ name: "VNavigationDrawer", setup: () => () => null }) };
});
vi.mock("vuetify/components/VSnackbar", async () => {
  const { defineComponent, h: render } = await import("vue");
  return { VSnackbar: defineComponent({ name: "VSnackbar", inheritAttrs: false, setup: (_props, { slots, attrs }) => () => render("div", { class: "v-snackbar", style: attrs.style, "data-testid": attrs["data-testid"] }, slots.default?.()) }) };
});

const ITEMS = [{ id: "7", name: "Milk" }, { id: "8", name: "Eggs" }];
const remove = { type: "button", label: "Remove this item", confirm: "Remove it?", do: [{ markObsolete: { record: "=data.item" } }] };
const DEFINITION = {
  home: "list",
  navigation: { items: [{ screen: "list", label: "List" }, { screen: "run", label: "Shop run" }, { screen: "items", label: "Items", settings: true }] },
  screens: {
    list: { content: [{ type: "text", value: "To get" }, { type: "fab", label: "Add", icon: "add", do: [{ notify: "Added" }] }, { type: "supporting", label: "Also", content: [{ type: "text", value: "Running low" }, { type: "text", value: "Got today" }] }] },
    run: { content: [{ type: "text", value: "Shops" }, { type: "supporting", label: "Low", narrow: "below", content: [{ type: "text", value: "Running low" }] }] },
    items: { data: { all: { from: "items" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }] }] },
    item: {
      params: { id: { type: "string" } },
      parent: "items",
      title: "Item",
      data: { item: { record: "items", id: "=params.id" } },
      content: [
        { type: "text", value: "Detail" },
        {
          type: "actions",
          content: [
            remove,
            { type: "button", label: "Edit", icon: "edit", do: [{ openDialog: "edit" }] },
            { type: "button", label: "Share", icon: "mail", do: [{ notify: "Shared" }] },
            { type: "button", label: "Star", icon: "star", do: [{ notify: "Starred" }] }
          ]
        },
        { type: "dialog", key: "edit", title: "Edit item", content: [] }
      ]
    }
  }
};
vi.mock("../../src/components/apps/appsApi.js", () => ({
  errorText: (error, fallback) => error?.message || fallback,
  appsApi: {
    get: async () => ({ app: { id: "1", slug: "shop", name: "Shop", kind: "app" }, definition: DEFINITION, tables: [], version: { draft: false } }),
    query: async (_slug, { query }) => (query === "all" ? { records: ITEMS } : query === "item" ? { record: ITEMS[0] } : { records: [] }),
    builder: async () => ({ builder: null })
  }
}));

// The frame and all it imports, read once as the file loads, before any test's time starts: imported inside the first
// test, its transform (seconds on a busy machine) ran out that test's time and the next ones', which waited on it too.
const { default: AppFrame } = await import("../../src/components/apps/AppFrame.vue");

/**
 * The frame on the screen at `path`, in a window `width` wide, as it shows once its screens have read. The server's
 * renderer draws a component once, as it starts: the frame is drawn again from its own state after its reads, inside
 * what it provides its parts; `change` (when given) changes the frame's own state before it is drawn again, as a press
 * would.
 */
async function frame(path, width, change = null) {
  caught.route = reactive({ params: { workspaceSlug: "home", slug: "shop", path }, query: {}, fullPath: `/apps/shop/${path.join("/")}`, path: `/apps/shop/${path.join("/")}` });
  let shown = null;
  const vuetify = () => createVuetify({ ...createMaterialVuetifyOptions(theme), ssr: { clientWidth: width, clientHeight: 800 } });
  const app = createSSRApp({ render: () => h(AppFrame) });
  app.mixin({
    created() {
      if (this.$.type === AppFrame) shown = this.$;
    }
  });
  app.use(vuetify());
  await renderToString(app);
  await promiseSteps();
  change?.(shown.setupState);
  const loadedFrame = { ...AppFrame, setup: () => shown.setupState };
  const again = createSSRApp({ render: () => h(loadedFrame) });
  for (const key of Reflect.ownKeys(shown.provides)) again.provide(key, shown.provides[key]);
  again.use(vuetify());
  return renderToString(again);
}
/** The parts drawn inside the element whose test id is `id`, by screen and place, and what each says is selected. */
function partsIn(html, id) {
  const start = html.indexOf(`data-testid="${id}"`);
  if (start < 0) return null;
  const tag = html.lastIndexOf("<", start);
  const name = /^<(\w+)/u.exec(html.slice(tag))[1];
  let depth = 0;
  let end = tag;
  for (const match of html.slice(tag).matchAll(new RegExp(`<(/?)${name}\\b[^>]*>`, "gu"))) {
    depth += match[1] ? -1 : 1;
    if (!depth) {
      end = tag + match.index + match[0].length;
      break;
    }
  }
  return [...html.slice(tag, end).matchAll(/data-part="([^"]*)" data-selected(?:="([^"]*)")?/gu)].map(([, part, selected]) => (selected ? `${part}[${selected}]` : part));
}
const mainParts = (html) => [...html.slice(html.indexOf("<main"), html.indexOf("</main>")).matchAll(/data-part="([^"]*)"/gu)].map(([, part]) => part);
/** The frame's top app bar, its overflow menu, and that menu's entries' words. */
const barOf = (html) => html.slice(html.indexOf("<header"), html.indexOf("</header>"));
const menuOf = (bar) => bar.slice(bar.indexOf('class="v-menu"'));
const entries = (menu) => [...menu.matchAll(/<div class="v-list-item-title"[^>]*>([^<]*)</gu)].map(([, title]) => title.trim());

describe("list-detail", () => {
  it("shows a screen opened from a list beside that list on an expanded window, its item selected", async () => {
    const html = await frame(["item", "7"], 1400);
    expect(partsIn(html, "app-list-pane")).toEqual(["items:content/0[7]"]);
    expect(mainParts(html)).toEqual(["item:content/0", "item:content/2"]);
    expect(html).toMatch(/<section class="app-pane app-pane--list"[^>]*style="flex-basis:400px;width:400px;"[^>]*aria-label="Items"/u);
  });

  it("keeps the list narrower on a window between 840 and 1199 wide, so the detail has the room", async () => {
    const html = await frame(["item", "7"], 1000);
    expect(html).toMatch(/<section class="app-pane app-pane--list"[^>]*style="flex-basis:320px;width:320px;"/u);
  });

  it("closes the detail on Up with no trail, to the list beside it", async () => {
    await frame(["item", "7"], 1400);
    const up = { params: { slug: "shop" }, query: {}, path: "/apps/shop", hash: "" };
    expect(caught.update(up, { params: { slug: "shop" }, query: {}, path: "/apps/shop/item/7" })).toEqual({ path: "/apps/shop/items", query: {}, hash: "" });
  });

  it("is one screen with its Up on a phone, the list's page being its own", async () => {
    const html = await frame(["item", "7"], 390);
    expect(partsIn(html, "app-list-pane")).toBeNull();
    expect(mainParts(html)).toEqual(["item:content/0", "item:content/2"]);
    const up = { params: { slug: "shop" }, query: {}, path: "/apps/shop", hash: "" };
    expect(caught.update(up, { params: { slug: "shop" }, query: {}, path: "/apps/shop/item/7" })).toBe(true);
  });
});

// A button's go opens another screen as the shell's next page (D-167), so Back comes here; from the list beside a detail
// (D-170) it shows another item in the detail's place, so Up still closes it. The router is the stand-in above, which
// notes each move.
describe("a button's go", () => {
  const goTo = (id) => ({ effects: [{ go: { screen: "item", params: { id } } }] });

  it("opens another screen as a page of its own", async () => {
    caught.pushed = [];
    await frame(["items"], 390, (state) => state.carryOut(goTo("8"), state.runtime));
    expect(caught.pushed).toEqual([["push", { path: "/apps/shop/item/8", query: {} }]]);
  });

  it("from the list beside a detail, shows the other item in the detail's place", async () => {
    caught.pushed = [];
    await frame(["item", "7"], 1400, (state) => state.carryOut(goTo("8"), state.paneRuntime));
    expect(caught.pushed).toEqual([["replace", { path: "/apps/shop/item/8", query: {} }]]);
  });
});

describe("list-detail's list pane", () => {
  // A record's page opened from another record's page (a course's unit, a person's private details) has no list of its
  // own kind to show beside it: the page it came from wants params of its own meaning ("id" is the course's, not the
  // unit's), so the unit's page fills the window, as a phone shows it, and Up goes back to the course.
  const nested = {
    home: "courses",
    navigation: { items: [{ screen: "courses", label: "Courses" }] },
    screens: {
      courses: { data: { all: { from: "items" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "course", params: { id: "=row.id" } } }] }] },
      course: { params: { id: { type: "string" } }, parent: "courses", data: { units: { from: "items" } }, content: [{ type: "list", rows: "=data.units", title: "=row.name", onOpen: [{ go: { screen: "unit", params: { id: "=row.id" } } }] }] },
      unit: { params: { id: { type: "string" } }, parent: "course", content: [{ type: "text", value: "A unit" }] }
    }
  };
  it("is a list screen of its own, never another record's page", async () => {
    const { listPaneOf } = await import("../../src/components/apps/appPanes.js");
    expect(listPaneOf(nested, "course", { expanded: true })).toBe("courses");
    expect(listPaneOf(nested, "unit", { expanded: true })).toBeNull();
    expect(listPaneOf(nested, "unit", { expanded: true, from: "course" })).toBeNull();
  });

  // The same address shows the same panes however it was reached (D-170: beside the screen Up returns to): a record's
  // page without a `parent`, opened afresh (a link, a reload, no step of the app's in the trail), has the app's first
  // screen as Up's way back, so the list there that opens it shows beside it, as when it was opened from that list.
  it("is the first screen's list for a page opened afresh, as when it was opened from there", async () => {
    const { listPaneOf } = await import("../../src/components/apps/appPanes.js");
    const flat = {
      home: "people",
      navigation: { items: [{ screen: "people", label: "People" }, { screen: "teams", label: "Teams" }] },
      screens: {
        people: { data: { all: { from: "people" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "person", params: { id: "=row.id" } } }] }] },
        teams: { data: { all: { from: "teams" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name" }] },
        person: { params: { id: { type: "string" } }, content: [{ type: "text", value: "A person" }] }
      }
    };
    expect([null, "people", "teams"].map((from) => listPaneOf(flat, "person", { expanded: true, from }))).toEqual(["people", "people", "people"]);
  });
});

describe("the supporting pane", () => {
  it("sits on the screen's right on an expanded window", async () => {
    const html = await frame(["list"], 1400);
    expect(mainParts(html)).toEqual(["list:content/0", "list:content/1"]);
    expect(partsIn(html, "app-supporting")).toEqual(["list:content/2/content/0", "list:content/2/content/1"]);
    expect(html).toMatch(/<aside class="app-pane app-pane--supporting"[^>]*style="flex-basis:360px;width:360px;"[^>]*aria-label="Also"/u);
    expect(html.indexOf("app-pane--supporting")).toBeGreaterThan(html.indexOf("</main>"));
  });

  // Under a screen's list on a phone, a pane that repeats some of it only adds length (Kitchen's Use first stacked
  // after 13 rows): it shows only beside the screen, unless it says it goes below (D-170 amended).
  it("isn't shown on a phone or a medium window, by default", async () => {
    for (const width of [390, 800]) {
      const html = await frame(["list"], width);
      expect([width, html.includes("app-pane--supporting")]).toEqual([width, false]);
      expect([width, mainParts(html)]).toEqual([width, ["list:content/0", "list:content/1"]]);
      expect([width, partsIn(html, "app-supporting")]).toEqual([width, null]);
    }
  });

  // Beside the pane, the screen is as wide as its 840px body column and margins (D-195, AppFrame.vue's
  // app-frame__main--beside), so the pane sits by the content, never across an empty band at the window's far side.
  const mainClasses = (html) => /<main\b[^>]*class="([^"]*)"/u.exec(html)?.[1].split(/\s+/u);
  it("narrows the screen to its column and margins while the pane is beside it", async () => {
    expect(mainClasses(await frame(["list"], 1400))).toEqual(["app-frame__main", "app-frame__main--fab", "app-frame__main--beside"]);
  });

  it("leaves the screen its whole width where the pane isn't beside it", async () => {
    expect(mainClasses(await frame(["run"], 390))).toEqual(["app-frame__main", "app-frame__main--above-bar"]);
    expect(mainClasses(await frame(["item", "7"], 1400))).toEqual(["app-frame__main"]);
  });

  it("sits under the screen's content on a phone when it says \"narrow\": \"below\"", async () => {
    const html = await frame(["run"], 390);
    expect(mainParts(html)).toEqual(["run:content/0", "run:content/1/content/0"]);
    expect(partsIn(html, "app-supporting")).toEqual(["run:content/1/content/0"]);
  });
});

describe("an app's snackbar", () => {
  const lift = (html) => /--app-snackbar-bottom:([^;"]*)/u.exec(html)?.[1];

  it("sits above a phone's navigation bar and the FAB over it", async () => {
    const html = await frame(["list"], 390);
    expect(lift(html)).toBe("152px");
    expect(html).toMatch(/<div class="v-snackbar" style="margin-bottom:calc\(8px \+ var\(--app-snackbar-bottom, 0px\)\);" data-testid="app-snackbar"/u);
  });

  it("sits above the navigation bar alone on a screen without a FAB, and at the foot with neither", async () => {
    expect(lift(await frame(["run"], 390))).toBe("80px");
    expect(lift(await frame(["run"], 1400))).toBe("0px");
  });
});

describe("a screen's actions in its top app bar", () => {
  it("leave out a button its showIf hides, as the rest of the screen does, keeping each one's place", async () => {
    const { barActions } = await import("../../src/components/apps/appPanes.js");
    const part = { path: "content/1", node: { type: "actions", content: [
      { type: "button", label: "Start", icon: "hourglass", showIf: "=row.status == \"\"" },
      { type: "button", label: "Done", icon: "done" },
      { type: "button", label: "Reopen", icon: "back", showIf: "=row.status == \"Done\"" }
    ] } };
    const { icons, overflow } = barActions(part, 2, (node) => node.showIf === undefined);
    expect([icons.map((button) => [button.node.label, button.path]), overflow]).toEqual([[["Done", "content/1/content/1"]], []]);
  });

  it("are icon buttons named by their labels, two at most, the rest in the overflow menu with the destructive one last", async () => {
    const bar = barOf(await frame(["item", "7"], 1400));
    const actions = bar.slice(bar.indexOf('class="app-bar-actions"'));
    const icons = [...actions.slice(0, actions.indexOf('class="v-menu"')).matchAll(/aria-label="([^"]*)"/gu)].map(([, label]) => label);
    expect(icons).toEqual(["Edit", "Share"]);
    const menu = actions.slice(actions.indexOf('class="v-menu"'));
    expect([...menu.matchAll(/<div class="v-list-item-title"[^>]*>([^<]*)</gu)].map(([, title]) => title)).toEqual(["Star", "Remove this item"]);
    expect(menu).toMatch(/app-bar-actions__item--destructive[^>]*>[\s\S]*?Remove this item/u);
  });

  it("put the destructive one in error", async () => {
    const html = await frame(["item", "7"], 1400);
    const item = /<div[^>]*app-bar-actions__item--destructive[^>]*>/u.exec(html)?.[0] ?? "";
    expect(item).toContain("text-error");
  });
});

// Point and ask (docs/ui-style.md, section 10), a button that stays on, says whether it is on: the bar's button on a
// wide window, pressed while the frame points.
describe("Point and ask in the app's bar", () => {
  it("says whether it is on", async () => {
    const pressed = async (pointing) => {
      const bar = barOf(await frame(["list"], 1400, (state) => { state.pointing = pointing; }));
      return /aria-pressed="([^"]*)"/u.exec(/<button\b[^>]*aria-label="Point and ask"[^>]*>/u.exec(bar)?.[0] ?? "")?.[1];
    };
    expect([await pressed(false), await pressed(true)]).toEqual(["false", "true"]);
  });
});

// D-170: a record's field reads value first, Material 3's two-line list item: its value the headline, its label under it
// as supporting text; the label still comes first in the page, so it is read as "Unit, bag".
describe("a field on a record's page", () => {
  // Its value as the headline and its label under it: appParts.vitest.js's field part.
  // A yes/no field never set reads as off, as its switch shows it: "No", never the dash of a field with nothing in it.
  it("shows a yes/no field that is off or never set as No", async () => {
    const { default: AppField } = await import("../../src/components/apps/AppField.vue");
    const { APP_SCREEN_KEY } = await import("../../src/components/apps/screenKeys.js");
    const shown = async (value) => {
      const runtime = {
        data: { item: { id: "7", fruit: value } },
        loading: new Set(),
        showsPictures: true,
        queryTable: () => ({ key: "items", fields: [{ key: "fruit", label: "Open once bought", type: "yesno" }] }),
        evaluate: (setting) => setting
      };
      const { html } = await rendered(AppField, { node: { type: "field", label: "Open once bought", value: "=data.item.fruit" } }, undefined, { provide: { [APP_SCREEN_KEY]: runtime } });
      return /<dd class="app-field__value"[^>]*>(?:<!--\[-->)?([^<]*)(?:<!--\]-->)?<\/dd>/u.exec(html)?.[1];
    };
    expect([await shown(null), await shown(false), await shown(true)]).toEqual(["No", "No", "Yes"]);
  });
});

// Part of a phone's record page (D-170 amended): the bar keeps one line, Material 3's small top app bar on a compact
// window: Up, the title, the screen's first action as an icon, the Ask pill, and one ⋮ menu holding the rest (the
// screen's other actions, the destructive one last in error, then the platform's entries), its groups apart by a divider
// only where both have entries.
describe("a record's bar on a phone", () => {
  const buttons = (bar) => [...bar.matchAll(/<button\b[^>]*>/gu)].map(([tag]) => /aria-label="([^"]*)"/u.exec(tag)?.[1] ?? "(words)");

  it("shows the screen's title, its first action as an icon and one More menu, nothing else", async () => {
    const bar = barOf(await frame(["item", "7"], 390));
    expect(/<h1[^>]*data-testid="app-screen-title"[^>]*>([^<]*)</u.exec(bar)?.[1]).toBe("Item");
    // Its buttons: the first action and the menu's; the menu's entries are its items, never buttons in the bar.
    expect(buttons(bar)).toEqual(["Edit", "More"]);
    expect(bar.match(/Ask the Builder/gu)).toHaveLength(1);
    expect(bar.match(/Point and ask/gu)).toHaveLength(1);
    expect(bar.match(/class="v-menu"/gu)).toHaveLength(1);
  });

  it("holds the other actions, the destructive one last, then the platform's entries, in one menu", async () => {
    const menu = menuOf(barOf(await frame(["item", "7"], 390)));
    // Where the app is kept open is the bar's (D-202), never the app's own menu: no Keep open with chats.
    expect(entries(menu)).toEqual(["Share", "Star", "Remove this item", "Settings", "Ask the Builder", "Point and ask", "App details"]);
    expect(menu).toMatch(/app-bar-actions__item--destructive[^>]*>[\s\S]*?Remove this item/u);
    expect(menu).toContain('role="menu"');
    expect(menu.match(/role="menuitem"/gu)).toHaveLength(7);
    expect(menu.match(/<hr[^>]*v-divider/gu)).toHaveLength(2);
  });

  it("keeps two icons on a medium window", async () => {
    const bar = barOf(await frame(["item", "7"], 800));
    expect(buttons(bar)).toEqual(["Edit", "Share", "More"]);
    // No Open beside chats or Open in new window (D-202): an app opens one way.
    expect(entries(menuOf(bar))).toEqual(["Star", "Remove this item", "Ask the Builder", "Point and ask", "App details"]);
  });
});

describe("the bar's overflow menu on a wide window", () => {
  it("draws no divider when the screen's actions are its only group", async () => {
    const menu = menuOf(barOf(await frame(["item", "7"], 1400)));
    expect(entries(menu)).toEqual(["Star", "Remove this item"]);
    expect(menu).not.toMatch(/v-divider/u);
  });
});

// One FAB a window (docs/ui-style.md, section 6: "at most one a screen"): beside a detail with a FAB of its own, the list
// pane's FAB isn't drawn, so two never float side by side, the list's stuck mid-window at the pane's foot; beside a
// detail without one, the list's stays at the pane's foot (D-170).
describe("list-detail's FABs", () => {
  const list = { content: [{ type: "list", rows: "=data.all" }, { type: "fab", label: "Add an item", do: [] }, { type: "supporting", narrow: "below", content: [{ type: "text", value: "Low" }] }] };
  it("leave out the list pane's FAB beside a detail that has one, and keep it beside one that hasn't", async () => {
    const { listPaneParts } = await import("../../src/components/apps/appPanes.js");
    const paths = (detailFab) => listPaneParts(list, { detailFab }).map((part) => `${part.node.type}:${part.path}`);
    expect([paths(true), paths(false)]).toEqual([
      ["list:content/0", "text:content/2/content/0"],
      ["list:content/0", "fab:content/1", "text:content/2/content/0"]
    ]);
  });
});
