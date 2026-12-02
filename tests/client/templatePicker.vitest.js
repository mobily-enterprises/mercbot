import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The template gallery as a picker (TemplateBrowser.vue, D-98, D-109): Enter in the search box picks the first template
// found, a library one by its slug and one of the home's own by its id; a gallery that couldn't load says so and loads
// again on Try again. The template routes are stand-ins.
const server = vi.hoisted(() => ({ fails: 0, reads: 0 }));
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: {
    gallery: async () => {
      server.reads += 1;
      if (server.fails > 0) {
        server.fails -= 1;
        throw new Error("Request failed with status 503.");
      }
      return {
        categories: [{ id: "home", name: "Home" }],
        templates: [
          { slug: "weekly-meal-planner", name: "Pantry", tag: "Meal planner", creator: "Mercbot", description: "Plans the week's dinners.", category: "home", team: true },
          { slug: "bill-tracker", name: "Ledger", tag: "Bill tracker", creator: "Mercbot", description: "Keeps the bills paid.", category: "home", team: true }
        ]
      };
    }
  },
  testedBadge: () => "Not tested yet",
  testedMeaning: () => ""
}));
const { default: TemplateBrowser } = await import("../../src/components/templates/TemplateBrowser.vue");

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const enter = (target) => ({ key: "Enter", target, preventDefault: vi.fn() });
// No DOM here: nothing is an element but the search box, which the picker knows by its ref.
vi.stubGlobal("Element", class {});

describe("the template picker", () => {
  it("picks the first template found when Enter is pressed in the search, the home's own by its id", async () => {
    const picked = [];
    const home = [{ id: "4", tag: "Dinner rota", description: "Who cooks which dinners.", usedBy: 2 }];
    const picker = bareMount(TemplateBrowser, { picking: true, home, onPick: (choice) => picked.push(choice) });
    await settle();
    picker.setup.query = "bills";
    picker.setup.onKeydown(enter(picker.setup.search));
    picker.setup.query = "dinners";
    picker.setup.onKeydown(enter(picker.setup.search));
    picker.setup.query = "nothing like it";
    picker.setup.onKeydown(enter(picker.setup.search));
    expect(picked).toEqual([{ library: "bill-tracker" }, { home: "4" }]);
    picker.unmount();
  });

  it("says the templates couldn't load, and reads them again on Try again", async () => {
    server.fails = 1;
    server.reads = 0;
    const picker = bareMount(TemplateBrowser, { picking: true });
    await settle();
    expect([picker.setup.failed, picker.setup.gallery]).toEqual([true, null]);
    await picker.setup.load();
    expect(picker.setup.failed).toBe(false);
    expect(picker.setup.gallery.templates.map((template) => template.slug)).toEqual(["weekly-meal-planner", "bill-tracker"]);
    expect(server.reads).toBe(2);
    picker.unmount();
  });
});
