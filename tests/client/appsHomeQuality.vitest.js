import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// BotApp Center in use (D-35): a change that fails says the page's own sentence when the connection was lost, never the
// transport's words, and the server's when it refused; the first-use "Create an app" tile and each table of My data are
// reached from the keyboard. The apps routes are stand-ins; what they answer is set per test.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "home" }, query: {} }));
const server = vi.hoisted(() => ({ pins: null, remove: null, tables: [], tablesFail: false, reads: { list: 0, tables: 0 } }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {}, push: () => {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => `/w/home${path}` }) }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("../../src/components/apps/useAppExit.js", () => ({ useAppExit: () => ({ label: ref("Back"), leave: () => {} }) }));
vi.mock("../../src/components/apps/useOpenApps.js", () => ({ useOpenApp: () => () => {}, opensInPlace: () => true }));
// The page's news that the apps changed: there's no window here to send it on.
vi.mock("../../src/components/apps/usePinnedApps.js", () => ({ appsChanged: () => {} }));
vi.mock("../../src/components/mercbot/shellPreferences.js", () => ({ shellPreferences: { appsIntroSeen: false } }));
for (const part of ["AppIconPicker", "AppRenameDialog", "AppsActivity", "AppsLook", "AppsScripts", "AppsTemplates", "AppTile", "AppUpdateDialog"]) {
  vi.doMock(`../../src/components/apps/${part}.vue`, () => ({ default: { render: () => null } }));
}
vi.mock("../../src/components/mercbot/MercbotConfirmDialog.vue", () => ({ default: { render: () => null } }));
vi.mock("@/components/mercbot/homeApi.js", () => ({ homePath: (path) => path, requestInHome: async () => ({}) }));
// Vuetify's card as it is, noting what the page gives the Create an app tile (its keydown handlers among it): there's no
// DOM here, so a key pressed on the tile is its keydown handlers called with that key.
const tiles = vi.hoisted(() => []);
vi.mock("vuetify/components/VCard", async (importOriginal) => {
  const vuetify = await importOriginal();
  const { defineComponent, h: draw } = await import("vue");
  const VCard = defineComponent({
    name: "VCard",
    inheritAttrs: false,
    setup: (_props, { slots, attrs }) => {
      if (attrs["data-testid"] === "create-app") tiles.push(attrs);
      return () => draw(vuetify.VCard, attrs, slots);
    }
  });
  return { ...vuetify, VCard };
});
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  ...(await original()),
  appsApi: {
    list: async () => (server.reads.list += 1, { apps: [{ id: "1", slug: "shop", name: "Shop", liveVersionId: "v1", updatedAt: "2026-12-01T10:00:00.000Z" }], pins: [], builder: null, canManage: true }),
    tables: async () => {
      server.reads.tables += 1;
      if (server.tablesFail) throw new Error("The tables couldn't load.");
      return { tables: server.tables };
    },
    retiredViews: async () => ({ views: [], apps: [] }),
    setPins: async () => server.pins(),
    removeApp: async () => server.remove()
  }
}));
const { buildHttpError, buildNetworkError } = await import("@jskit-ai/http-runtime/client");
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

/** BotApp Center on `tab`, its setup run through `steps` before it draws: what it drew. */
async function page(tab, steps) {
  route.query = tab === "apps" ? {} : { tab };
  return (await rendered(AppsHome, {}, steps, { components: { RouterLink: RouterLinkAnchor }, quiet: true })).html;
}

describe("BotApp Center when a change fails", () => {
  it("says pinning didn't work when the connection was lost, never the transport's words", async () => {
    server.pins = () => Promise.reject(buildNetworkError(new TypeError("Failed to fetch")));
    let said = null;
    await page("apps", async (setup) => {
      await setup.load();
      await setup.togglePin({ id: "1", slug: "shop" });
      said = { ...setup.snackbar };
    });
    expect([said.text, said.color]).toEqual(["Pinning didn't work. Couldn't reach Mercbot. Check your connection and try again.", "error"]);
  });

  // The server keeps at most 8 pins and drops the rest: a Pin it dropped says so, rather than nothing.
  it("says an app isn't pinned, and why, when the full sidebar dropped it", async () => {
    server.pins = async () => ({ pins: ["2", "3", "4", "5", "6", "7", "8", "9"] });
    let said = null;
    await page("apps", async (setup) => {
      await setup.load();
      await setup.togglePin({ id: "1", slug: "shop", name: "Shop" });
      said = { ...setup.snackbar };
    });
    expect([said.text, said.color]).toEqual(["Shop isn't pinned: the sidebar holds 8 pinned apps, so unpin one first.", "error"]);
  });

  it("says the server's own words when it refused to remove an app", async () => {
    server.remove = () => Promise.reject(buildHttpError({ status: 403 }, { error: "Only the home's owners and admins can remove an app.", code: "apps_remove_forbidden" }));
    let said = null;
    await page("apps", async (setup) => {
      await setup.load();
      setup.removing = { slug: "shop", name: "Shop" };
      await setup.removeApp();
      said = { ...setup.snackbar };
    });
    expect([said.text, said.color]).toEqual(["Only the home's owners and admins can remove an app.", "error"]);
  });
});

/** The Create an app tile as the page draws it, and a key pressed on it: what its explanation is then. The tests compile
 * the page for the server, which keeps the tile's keydown handlers but not their key modifiers (.enter, .space, .self,
 * .prevent): which keys open it, and the page not scrolling on Space, are the browser's to show. */
async function createTile() {
  tiles.length = 0;
  let state = null;
  await page("apps", async (setup) => {
    await setup.load();
    state = setup;
  });
  const tile = tiles.at(-1);
  const press = (key) => {
    const target = {};
    const event = { key, target, currentTarget: target, preventDefault: () => {}, stopPropagation: () => {} };
    for (const handler of [tile.onKeydown].flat().filter(Boolean)) handler(event);
    return state.explaining;
  };
  return { state, press };
}

describe("BotApp Center from the keyboard", () => {
  it("reaches the Create an app tile, a button", async () => {
    const html = await page("apps", async (setup) => {
      await setup.load();
    });
    expect(html).toMatch(/<div[^>]*data-testid="create-app"[^>]*>/u);
    const tile = /<div[^>]*data-testid="create-app"[^>]*>/u.exec(html)[0];
    expect(tile).toContain('tabindex="0"');
    expect(tile).toContain('role="button"');
  });

  it("opens the Create an app tile's explanation from the keyboard", async () => {
    const tile = await createTile();
    expect([tile.state.explaining, tile.press("Enter")]).toEqual([false, true]);
  });

  it("reaches each table of My data as a link to it", async () => {
    server.tables = [{ id: "t1", key: "orders", label: "Orders", fields: [], count: 3, usedBy: [] }];
    const html = await page("data", async (setup) => {
      setup.loadTables();
      await nextTurn();
    });
    expect(html).toMatch(/<a[^>]*href="\/w\/home\/apps\/data\/orders"[^>]*>Orders<\/a>/u);
  });
});

// My data's Try again reads again what failed, the tables, never the apps and the Removed list as well.
describe("BotApp Center's My data when its tables couldn't load", () => {
  it("Try again reads the tables again, and only them", async () => {
    server.tablesFail = true;
    route.query = { tab: "data" };
    const { drawn } = await renderedWithPresses(AppsHome, {}, { components: { RouterLink: RouterLinkAnchor }, drive: async (setup) => {
      await setup.load();
      await nextTurn();
    } });
    server.tablesFail = false;
    const before = { ...server.reads };
    await pressOf(drawn, "VBtn", "Try again")();
    await nextTurn();
    expect([server.reads.tables - before.tables, server.reads.list - before.list]).toEqual([1, 0]);
  });
});
