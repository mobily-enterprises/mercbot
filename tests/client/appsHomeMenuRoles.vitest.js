import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { RouterLinkAnchor } from "./routerLinkAnchor.js";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// BotApp Center's My BotApps (AppsHome.vue) to a screen reader as to the eye: its main is named BotApp Center, so it's
// told from the other mains of a page; a tile's menu is a menu named by its button ("App menu: Shop"), which says it
// opens a menu, its choices menu items, with a menu's keys (docs/ui-style.md, "Menus"); the Show chips are a group named Show of toggle buttons, the one chosen pressed. The apps routes are
// stand-ins; Vuetify's menus are drawn in place, open, as a page shows them once opened.
const route = vi.hoisted(() => ({ params: { workspaceSlug: "home" }, query: {} }));
vi.mock("vue-router", () => ({ useRoute: () => route, useRouter: () => ({ replace: () => {}, push: () => {} }) }));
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
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
const server = vi.hoisted(() => ({ apps: [], canManage: true, retired: [] }));
vi.mock("../../src/components/apps/appsApi.js", async (original) => ({
  errorText: (await original()).errorText,
  appsApi: {
    list: async () => ({ apps: server.apps, pins: [], builder: null, canManage: server.canManage }),
    tables: async () => ({ tables: [] }),
    retiredViews: async () => ({ views: [], apps: server.retired })
  }
}));
const { default: AppsHome } = await import("../../src/components/apps/AppsHome.vue");

const SHOP = { id: "1", slug: "shop", name: "Shop", kind: "app", liveVersionId: "v1", updatedAt: "2026-12-01T10:00:00.000Z" };
const LOOKS = { id: "2", slug: "looks", name: "Looks", kind: "view", liveVersionId: "v1", updatedAt: "2026-12-01T10:00:00.000Z" };

/** My BotApps with `apps` (and `retired`), read, then `steps` on its setup: its HTML. */
async function myBotApps({ apps, retired = [], canManage = true }, steps = () => {}) {
  Object.assign(server, { apps, retired, canManage });
  const drive = async (setup) => {
    await setup.load();
    steps(setup);
  };
  return (await rendered(AppsHome, {}, drive, { components: { RouterLink: RouterLinkAnchor }, directives: { pending: { getSSRProps: () => ({}) } }, quiet: true })).html;
}

/** My BotApps with `apps`, read, its menus drawn: its HTML and what it drew. */
async function withMenus({ apps, canManage = true }) {
  Object.assign(server, { apps, retired: [], canManage });
  return renderedWithPresses(AppsHome, {}, { drive: (setup) => setup.load(), components: { RouterLink: RouterLinkAnchor } });
}

describe("a tile's menu in My BotApps", () => {
  it("is a menu named by its button, App menu: Shop, which says it opens a menu, its choices menu items, for an owner", async () => {
    expect(menusIn((await withMenus({ apps: [SHOP] })).html)).toEqual([{
      name: "App menu: Shop",
      opener: ["menu", "false"],
      items: [["menuitem", "Pin to sidebar"], ["menuitem", "Rename"], ["menuitem", "Change picture"], ["menuitem", "Remove app"]]
    }]);
  });

  it("is a menu named View menu for a view, its one choice a menu item, for a member", async () => {
    expect(menusIn((await withMenus({ apps: [LOOKS], canManage: false })).html)).toEqual([
      { name: "View menu: Looks", opener: ["menu", "false"], items: [["menuitem", "Change picture"]] }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await withMenus({ apps: [SHOP] })).drawn, 4)).toEqual(menuKeys(4));
  });
});

describe("My BotApps' Show chips", () => {
  /** The role of what's named Show, and each control that says whether it's pressed: [its words, its role, pressed]. */
  async function chips(steps) {
    const html = await myBotApps({ apps: [SHOP, LOOKS], retired: [{ app: "old", title: "Old shop", icon: "apps", color: "#1E5BD8", removedAt: "2026-12-01T10:00:00.000Z" }] }, steps);
    const group = elements(html, /aria-label="Show"/u).map((each) => each.role);
    const words = wordsIn(html, /aria-pressed="/u);
    const each = elements(html, /aria-pressed="/u).map((chip, index) => [words[index], chip.role, chip["aria-pressed"]]);
    return { group, each };
  }

  it("are a group named Show of toggle buttons, All pressed at first", async () => {
    expect(await chips()).toEqual({
      group: ["group"],
      each: [["All", "button", "true"], ["Apps", "button", "false"], ["Views", "button", "false"], ["Removed", "button", "false"]]
    });
  });

  it("press the one chosen, and only it", async () => {
    expect((await chips((setup) => (setup.showing = "retired"))).each.map(([words, , pressed]) => [words, pressed]))
      .toEqual([["All", "false"], ["Apps", "false"], ["Views", "false"], ["Removed", "true"]]);
  });
});

describe("BotApp Center's main", () => {
  // Named by its visible title, the page's heading (normal-mode cleanup).
  it("is named BotApp Center", async () => {
    const html = await myBotApps({ apps: [SHOP] });
    const mains = elements(html, /^<main[\s>]/u);
    const named = mains.map((main) => new RegExp(`<h1[^>]*id="${main["aria-labelledby"]}"[^>]*>([^<]*)</h1>`, "u").exec(html)?.[1]);
    expect(named).toEqual(["BotApp Center"]);
  });
});
