import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { rendered } from "./ssrRendered.js";
import { stubGlobalForFile } from "./fileGlobals.js";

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

const enter = (target) => ({ key: "Enter", target, preventDefault: vi.fn() });
// No DOM here: an element stands in for the input the key comes from, inside the search field Vuetify draws round it
// (the field's root, which the picker marks), as the browser hands the key to the picker.
stubGlobalForFile("Element", class {});
const searchInput = Object.assign(new Element(), { closest: (selector) => (selector === "[data-template-search]" ? {} : null) });

describe("the template picker", () => {
  it("picks the first template found when Enter is pressed in the search, the home's own by its id", async () => {
    const picked = [];
    const home = [{ id: "4", tag: "Dinner rota", description: "Who cooks which dinners.", usedBy: 2 }];
    const picker = bareMount(TemplateBrowser, { picking: true, home, onPick: (choice) => picked.push(choice) });
    await nextTurn();
    picker.setup.query = "bills";
    picker.setup.onKeydown(enter(searchInput));
    picker.setup.query = "dinners";
    picker.setup.onKeydown(enter(searchInput));
    picker.setup.query = "nothing like it";
    picker.setup.onKeydown(enter(searchInput));
    expect(picked).toEqual([{ library: "bill-tracker" }, { home: "4" }]);
    picker.unmount();
  });

  it("says the templates couldn't load, and reads them again on Try again", async () => {
    server.fails = 1;
    server.reads = 0;
    const picker = bareMount(TemplateBrowser, { picking: true });
    await nextTurn();
    expect([picker.setup.failed, picker.setup.gallery]).toEqual(["The templates couldn't be loaded.", null]);
    await picker.setup.load();
    expect(picker.setup.failed).toBe("");
    expect(picker.setup.gallery.templates.map((template) => template.slug)).toEqual(["weekly-meal-planner", "bill-tracker"]);
    expect(server.reads).toBe(2);
    picker.unmount();
  });
});

describe("the template picker's search box", () => {
  it("says in its placeholder what it searches, as its name does", async () => {
    const { html } = await rendered(TemplateBrowser, { picking: true, home: [] });
    expect(/<input[^>]*type="search"[^>]*>/u.exec(html)?.[0]).toMatch(/placeholder="Search templates"[^>]*aria-label="Search templates"/u);
  });

  it("is marked round its input, so the picker knows a key pressed in it", async () => {
    const { html } = await rendered(TemplateBrowser, { picking: true, home: [] });
    expect(html).toMatch(/<div class="v-input[^"]*mb-tbrowse__search[^"]*"[^>]*data-template-search[^>]*>(?:(?!<div class="v-input )[\s\S])*<input[^>]*type="search"/u);
  });
});

// A home's own template has no name of its own, only its tag (D-98): in the picker it shows as the tag chip it is
// everywhere else, beside how many bots use it, so it isn't read as a bot's name (UX pass).
describe("the home's own templates in the picker", () => {
  it("show each tag as a tag chip", async () => {
    const { html } = await rendered(TemplateBrowser, { picking: true, home: [{ id: "4", tag: "customers", description: "Keeps the customer list.", usedBy: 1 }] }, (setup) => setup.load());
    expect(html).toMatch(/<span class="mb-ttag mb-ttag--small mb-tbrowse__home-tag">customers<\/span>/u);
  });
});
