import { describe, expect, it, vi } from "vitest";
import { keysIn, menuKeys, menusIn } from "./menuPattern.js";
import { renderedWithPresses } from "./ssrPresses.js";

// Settings → Recurring tasks' two menus (docs/ui-style.md, "Menus"), Sort and a task's ⋯, as a screen reader and the
// keyboard meet them: each opener says it opens a menu, each menu is named by its opener; Sort's rows are a choice, the
// chosen one checked, a task's rows menu items; and the keys are a menu's. Vuetify's menus are drawn in place, open; the
// route is a stand-in, read before the section renders.
vi.mock("vuetify/components/VMenu", async (original) => (await import("./menuPattern.js")).drawnOpen(await original()));
vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal();
  const onMounted = (hook) => (vue.getCurrentInstance()?.type.__name === "MercbotSettingsRecurringTasks" ? vue.onServerPrefetch(hook) : vue.onMounted(hook));
  return { ...vue, onMounted };
});
const CHEF = { id: "7", name: "Chef", color: "#1E86FC", shape: "cloud", archived: false };
const NEWS = {
  kind: "routine", id: "1", name: "Morning news", bot: CHEF, where: { chatId: "5", chatTitle: "Team" }, schedule: "Every day at 7:00",
  nextRunAt: null, lastRunAt: null, state: "running", why: null, madeByYou: true, cost: null,
  can: { pause: true, resume: false, edit: true, delete: true }
};
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: { recurringTasks: async () => ({ tasks: [NEWS], costScope: "home", others: null, notListedNano: 0 }) }
}));
const { default: MercbotSettingsRecurringTasks } = await import("../../src/components/mercbot/MercbotSettingsRecurringTasks.vue");

/** The section with one routine, read, after `steps` on its setup: its HTML and what it drew. */
const section = (steps = () => {}) => renderedWithPresses(MercbotSettingsRecurringTasks, {}, { drive: steps });

describe("Recurring tasks' Sort", () => {
  it("opens a menu named Sort: by bot, a choice of By bot and By cost, By bot checked", async () => {
    expect(menusIn((await section()).html)[0]).toEqual({
      name: "Sort: by bot",
      opener: ["menu", "false"],
      items: [["menuitemradio", "By bot", "true"], ["menuitemradio", "By cost", "false"]]
    });
  });

  it("checks By cost, and only it, once the tasks are sorted by cost", async () => {
    const { html } = await section((setup) => { setup.sort = "cost"; });
    expect([menusIn(html)[0].name, menusIn(html)[0].items]).toEqual(["Sort: by cost", [["menuitemradio", "By bot", "false"], ["menuitemradio", "By cost", "true"]]]);
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await section()).drawn, 2)).toEqual(menuKeys(2));
  });
});

describe("a recurring task's ⋯", () => {
  it("opens a menu named More for its task, of Pause, Open chat, Edit and Delete, each a menu item", async () => {
    expect(menusIn((await section()).html)[1]).toEqual({
      name: "More for Morning news",
      opener: ["menu", "false"],
      items: [["menuitem", "Pause"], ["menuitem", "Open chat"], ["menuitem", "Edit"], ["menuitem", "Delete"]]
    });
  });

  it("moves with the arrows, wrapping, Home and End, and leaves with Tab; Enter, Space and Escape are Vuetify's", async () => {
    expect(keysIn((await section()).drawn, 4, 1)).toEqual(menuKeys(4));
  });
});
