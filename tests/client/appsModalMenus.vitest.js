import { beforeEach, describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Connect apps' two menus (docs/ui-style.md, "Menus") as a screen reader and the keyboard meet them: the More category
// chip opens a menu of the other categories, a choice, each a radio menu item checked when it's the one shown; a private
// skill's Publish opens a menu whose one row, Sharing skills is coming later, is a menu item that can't be chosen. Each
// opener says it opens a menu, each menu is named by it, and the keys are a menu's. The apps' routes are stand-ins; the
// modal's dialog and Vuetify's menus are drawn in place, open.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("vuetify/components/VDialog", () => import("./inPlaceDialog.js"));
const server = vi.hoisted(() => ({ listed: null }));
vi.mock("../../src/components/mercbot/pluginsApi.js", () => ({ pluginsApi: { list: async () => server.listed }, openSignIn: () => {} }));
vi.mock("../../src/components/mercbot/homesApi.js", async () => {
  const { computed } = await import("vue");
  return { useHomes: () => ({ current: computed(() => ({ name: "Rossi family", role: "owner" })) }) };
});
vi.mock("vue-router", () => ({ useRouter: () => ({ push: () => {}, replace: () => {} }), useRoute: () => ({ query: {} }) }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
const { default: MercbotAppsModal } = await import("../../src/components/mercbot/MercbotAppsModal.vue");

const SKILL = { id: "s1", name: "Weekly report", description: "Sums up the week", instructions: "Write it on Fridays." };
beforeEach(() => { server.listed = { plugins: [], skills: [SKILL], managesHome: true }; });

/** Connect apps open with `props`, its list read, then `drive` on its setup: its HTML and what it drew. */
const modal = (props = {}, drive = () => {}) => renderedWithPresses(MercbotAppsModal, { modelValue: true, ...props }, {
  clientWidth: 1280,
  drive: async (setup) => {
    await vi.waitFor(() => expect(setup.loaded).toBe(true));
    await drive(setup);
  }
});
const CATEGORIES = ["Data", "Sales", "Marketing", "Finance", "Research", "Support"];

describe("Connect accounts' More category chip", () => {
  it("opens a menu named More of the other categories, each a radio menu item, none checked while All shows", async () => {
    expect(menusIn((await modal()).html)).toEqual([
      { name: "More", opener: ["menu", "false"], items: CATEGORIES.map((name) => ["menuitemradio", name, "false"]) }
    ]);
  });

  it("checks the category shown, and only it, its menu named by it as its chip is", async () => {
    expect(menusIn((await modal({}, (setup) => { setup.category = "Finance"; })).html)).toEqual([
      { name: "Finance", opener: ["menu", "false"], items: CATEGORIES.map((name) => ["menuitemradio", name, name === "Finance" ? "true" : "false"]) }
    ]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await modal()).drawn, 6)).toEqual(menuKeys(6));
  });
});

describe("a private skill's Publish", () => {
  /** Connect apps open on the private skill. */
  const skillPage = () => modal({ skillId: "s1" }, (setup) => setup.openSkill(SKILL));

  it("opens a menu named Publish whose one row, Sharing skills is coming later, is a menu item that can't be chosen", async () => {
    expect(menusIn((await skillPage()).html)).toEqual([
      { name: "Publish", opener: ["menu", "false"], items: [["menuitem", "Sharing skills is coming later", "aria-disabled=true"]] }
    ]);
  });

  it("keeps the focus on its one row with the arrows, Home and End, and leaves with Tab", async () => {
    expect(keysIn((await skillPage()).drawn, 1)).toEqual(menuKeys(1));
  });
});
