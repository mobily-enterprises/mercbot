import { ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { promiseSteps } from "./settle.js";
import { rendered, shownChecks, textOf, wordsIn } from "./ssrRendered.js";

// BotApp Center's own states (D-35, D-149, D-162): when each app changed, the notice an app removed from its details
// brings, what Bring back, a new picture and Create an app say when they fail, a rename, Has updates for someone who
// can't update, My data with no tables, and the in-place alerts of lists that couldn't be read, whose Try again reads
// them again. The apps routes are stand-ins: what they answer is set per test, and the reads are counted.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "home" }, query: {} }));
const replaced = vi.hoisted(() => []);
const server = vi.hoisted(() => ({ apps: [], canManage: true, lists: 0, listFails: false, retired: [], retiredReads: 0, retiredFails: false, tables: [], refusal: null }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: (to) => replaced.push(to), push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: true } }));
vi.mock("../../src/theme/palettes.js", () => ({ APP_COLOURS: [{ value: "#1E5BD8", name: "Blue" }] }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
// Vuetify's button as it is, noting each one drawn with its words and what pressing it does: there's no DOM here, so a
// press is its click handler called.
const buttons = vi.hoisted(() => []);
vi.mock("vuetify/components/VBtn", async (importOriginal) => {
  const vuetify = await importOriginal();
  const { defineComponent, h: draw } = await import("vue");
  const VBtn = defineComponent({
    name: "VBtn",
    inheritAttrs: false,
    setup: (_props, { slots, attrs }) => {
      buttons.push({ attrs, words: () => (slots.default?.() || []).map((node) => (typeof node.children === "string" ? node.children : "")).join("").trim() });
      return () => draw(vuetify.VBtn, attrs, slots);
    }
  });
  return { ...vuetify, VBtn };
});
const failure = () => Object.assign(new Error("Request failed with status 502."), { status: 502 });
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: async () => {
      server.lists += 1;
      if (server.listFails) throw failure();
      return { apps: server.apps, pins: [], builder: null, canManage: server.canManage };
    },
    tables: async () => ({ tables: server.tables }),
    retiredViews: async () => {
      server.retiredReads += 1;
      if (server.retiredFails) throw failure();
      return { views: [], apps: server.retired };
    },
    bringBack: async (key) => {
      if (server.refusal) throw server.refusal;
      server.retired = server.retired.filter((app) => app.app !== key);
      return { title: "Old shop" };
    },
    setAppIcon: async () => {
      if (server.refusal) throw server.refusal;
      return {};
    },
    builder: async () => {
      if (server.refusal) throw server.refusal;
      return { builder: { id: "3", name: "Mercbot" } };
    }
  }
}));
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

const SHOP = { id: "1", slug: "shop", name: "Shop", liveVersionId: "v1", updatedAt: "2026-12-01T10:00:00.000Z" };
const removedApp = (app, title, removedAt) => ({ app, title, icon: "apps", color: "#1E5BD8", removedAt });

/** The home's apps routes as `given` sets them, the counts at 0. */
function serve(given = {}) {
  Object.assign(server, { apps: [SHOP], canManage: true, lists: 0, listFails: false, retired: [], retiredReads: 0, retiredFails: false, tables: [], refusal: null }, given);
  route.query = {};
  replaced.length = 0;
}

/** BotApp Center on `tab`, its setup run through `steps` before it draws: its HTML. */
async function page(tab, steps) {
  route.query = tab === "apps" ? {} : { tab };
  buttons.length = 0;
  // The page registers v-pending for every screen (main.js); its server rendering adds nothing here.
  return (await rendered(AppsHome, {}, steps, { components: { RouterLink: RouterLinkAnchor }, directives: { pending: { getSSRProps: () => ({}) } }, quiet: true })).html;
}

/** BotApp Center mounted, its lists read. */
async function mounted() {
  const home = bareMount(AppsHome);
  await promiseSteps();
  return home;
}

afterEach(() => {
  vi.useRealTimers();
});
/** The page's window, told the home's apps changed (usePinnedApps), for the work that tells it. */
const pageWindow = () => vi.stubGlobal("window", { dispatchEvent: () => true });

describe("an app tile's line saying when it changed", () => {
  // Each app changed this long before the clock's now, in minutes.
  const NOW = new Date("2026-12-12T12:00:00.000Z");
  const before = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();
  async function changedLines(minutes) {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    serve({ apps: minutes.map((each, index) => ({ ...SHOP, id: String(index), slug: `app${index}`, updatedAt: before(each) })) });
    const html = await page("apps", (setup) => setup.load());
    return wordsIn(html, /class="mb-text-12 text-on-surface-variant"/u);
  }

  it("says just now within half a minute", async () => {
    expect(await changedLines([0, 0.4])).toEqual(["changed just now", "changed just now"]);
  });

  it("says how many minutes ago within the hour", async () => {
    expect(await changedLines([1, 5, 59])).toEqual(["changed 1 min ago", "changed 5 min ago", "changed 59 min ago"]);
  });

  it("says how many hours ago from the hour, within the day", async () => {
    expect(await changedLines([60, 180, 1439])).toEqual(["changed 1 h ago", "changed 3 h ago", "changed 24 h ago"]);
  });

  it("says the day it changed from a day before", async () => {
    expect(await changedLines([1440])).toEqual([`changed ${new Date(before(1440)).toLocaleDateString()}`]);
  });
});

describe("BotApp Center opened by an app removed from its own details", () => {
  it("says the app is removed and where to bring it back", async () => {
    serve();
    route.query = { removed: "Shop" };
    const home = bareMount(AppsHome);
    expect([home.setup.snackbar.text, home.setup.snackbar.color]).toEqual(["Shop is removed. Bring it back any time from Removed.", undefined]);
    home.unmount();
  });

  it("takes the notice out of its address, so it's said once", async () => {
    serve();
    route.query = { tab: "data", removed: "Shop" };
    const home = bareMount(AppsHome);
    expect(replaced).toStrictEqual([{ query: { tab: "data", removed: undefined } }]);
    home.unmount();
  });

  it("says nothing, and leaves its address, when no app was removed", async () => {
    serve();
    const home = bareMount(AppsHome);
    expect([home.setup.snackbar.open, replaced]).toEqual([false, []]);
    home.unmount();
  });
});

describe("the Show filter chips", () => {
  // Vuetify draws the chosen chip's filter check (the others' are hidden), and the theme draws none beside it.
  it("show the chosen one pressed, with one check", async () => {
    serve({ retired: [removedApp("old-shop", "Old shop", "2026-12-01T10:00:00Z")] });
    const html = await page("apps", (setup) => setup.load());
    expect([wordsIn(html, /aria-pressed="true"/u), shownChecks(html)]).toEqual([["All"], 1]);
  });
});

describe("Bring back", () => {
  it("says it couldn't be brought back, in the error colour, when the server failed", async () => {
    serve({ retired: [removedApp("old-shop", "Old shop", "2026-12-01T10:00:00Z")] });
    const home = await mounted();
    server.refusal = failure();
    home.setup.showing = "retired";
    await home.setup.bringBack(home.setup.state.retired[0]);
    expect([home.setup.snackbar.text, home.setup.snackbar.color, home.setup.showing]).toEqual(["It couldn't be brought back. Something went wrong on Mercbot's side. Try again.", "error", "retired"]);
    home.unmount();
  });

  it("goes back to All once the last removed one is back", async () => {
    pageWindow();
    serve({ retired: [removedApp("old-shop", "Old shop", "2026-12-01T10:00:00Z")] });
    const home = await mounted();
    home.setup.showing = "retired";
    await home.setup.bringBack(home.setup.state.retired[0]);
    expect([home.setup.snackbar.text, home.setup.showing, home.setup.state.retired]).toEqual(["Old shop is back.", "all", []]);
    home.unmount();
  });

  it("stays on Removed while others are left to bring back", async () => {
    pageWindow();
    serve({ retired: [removedApp("old-shop", "Old shop", "2026-12-01T10:00:00Z"), removedApp("old-diary", "Old diary", "2026-11-01T10:00:00Z")] });
    const home = await mounted();
    home.setup.showing = "retired";
    await home.setup.bringBack(home.setup.state.retired[0]);
    expect([home.setup.showing, home.setup.state.retired.map((tile) => tile.title)]).toEqual(["retired", ["Old diary"]]);
    home.unmount();
  });
});

describe("an app's new picture", () => {
  it("says the picture couldn't be saved, in the error colour, and keeps the picker open, when the server failed", async () => {
    serve();
    const home = await mounted();
    home.setup.picking = SHOP;
    server.refusal = failure();
    await home.setup.saveIcon({ icon: "cart", color: "#1E5BD8" });
    expect([home.setup.snackbar.text, home.setup.snackbar.color, home.setup.picking?.slug, home.setup.savingIcon]).toEqual(["The picture couldn't be saved. Something went wrong on Mercbot's side. Try again.", "error", "shop", false]);
    home.unmount();
  });
});

describe("Create an app", () => {
  it("says the Builder's chat couldn't open, in the error colour, when the server failed", async () => {
    serve();
    const home = await mounted();
    server.refusal = failure();
    await home.setup.newApp();
    expect([home.setup.snackbar.text, home.setup.snackbar.color]).toEqual(["The Builder's chat couldn't open. Something went wrong on Mercbot's side. Try again.", "error"]);
    home.unmount();
  });
});

describe("an app renamed", () => {
  it("says it's renamed, and reads the apps again", async () => {
    serve();
    const home = await mounted();
    home.setup.renaming = SHOP;
    const lists = server.lists;
    await home.setup.renamed("Corner shop");
    expect([home.setup.snackbar.text, home.setup.renaming, server.lists - lists]).toEqual(["Renamed Corner shop.", null, 1]);
    home.unmount();
  });
});

describe("an app with an update", () => {
  const UPDATED = { ...SHOP, templateKey: "shop", templateUpdate: { version: 2 } };

  it("tells a member who can't update it that an owner or admin can, with no Has updates! to press", async () => {
    serve({ apps: [UPDATED], canManage: false });
    const html = await page("apps", (setup) => setup.load());
    expect([textOf(html).includes("Has updates: an owner or admin can update it"), html.includes('data-testid="app-has-updates"')]).toEqual([true, false]);
  });

  it("offers owners and admins Has updates! to press", async () => {
    serve({ apps: [UPDATED], canManage: true });
    const html = await page("apps", (setup) => setup.load());
    expect([textOf(html).includes("Has updates: an owner or admin can update it"), wordsIn(html, /data-testid="app-has-updates"/u)]).toEqual([false, ["Has updates!"]]);
  });
});

describe("My data in a home with no tables", () => {
  it("says there are none yet, and that the Builder makes them", async () => {
    serve({ tables: [] });
    const html = await page("data", async (setup) => {
      setup.loadTables();
      await promiseSteps();
    });
    expect(wordsIn(html, /<td colspan="4" class="text-on-surface-variant"/u)).toEqual(["No tables yet. The Builder makes them when it makes an app."]);
  });
});

/** The Try again buttons drawn, in order. */
const tryAgain = () => buttons.filter((button) => button.words() === "Try again");

describe("My BotApps whose apps couldn't be read", () => {
  it("says so in an alert with Try again", async () => {
    serve({ listFails: true });
    const html = await page("apps", (setup) => setup.load());
    expect(wordsIn(html, /class="v-alert[^"]*v-alert--variant-tonal[^"]*"(?![^>]*apps-retired-problem)/u)).toEqual(["The apps couldn't load. Something went wrong on Mercbot's side. Try again. Try again"]);
  });

  it("reads the apps again when its Try again is pressed", async () => {
    serve({ listFails: true });
    let home = null;
    await page("apps", async (setup) => {
      await setup.load();
      home = setup;
    });
    server.listFails = false;
    const lists = server.lists;
    await tryAgain()[0].attrs.onClick();
    expect([server.lists - lists, home.state.problem, home.state.apps.map((app) => app.slug)]).toEqual([1, "", ["shop"]]);
  });
});

describe("My BotApps whose Removed list couldn't be read", () => {
  it("says so in its alert with Try again", async () => {
    serve({ retiredFails: true });
    const html = await page("apps", (setup) => setup.load());
    expect(wordsIn(html, /data-testid="apps-retired-problem"/u)).toEqual(["Removed apps and views couldn't load. Something went wrong on Mercbot's side. Try again. Try again"]);
  });

  it("reads the Removed list again, and only it, when its Try again is pressed", async () => {
    serve({ retiredFails: true, retired: [removedApp("old-shop", "Old shop", "2026-12-01T10:00:00Z")] });
    let home = null;
    await page("apps", async (setup) => {
      await setup.load();
      home = setup;
    });
    server.retiredFails = false;
    const [lists, reads] = [server.lists, server.retiredReads];
    await tryAgain()[0].attrs.onClick();
    expect([server.lists - lists, server.retiredReads - reads, home.state.retiredProblem, home.state.retired.map((tile) => tile.title)]).toEqual([0, 1, "", ["Old shop"]]);
  });
});
