import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { rendered, wordsIn } from "./ssrRendered.js";
import { galleryView } from "../../src/components/templates/galleryView.js";

// The gallery's sections (galleryView.js, TemplateBrowser.vue, D-43): under All, each job area shows its first 6
// templates, with View all when it has more; View all shows that area in full; the Mercbot team chip shows the team's
// templates alone. The template routes are a stand-in answering this gallery.
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { gallery: async () => GALLERY },
  testedBadge: () => "Not tested yet",
  testedMeaning: () => ""
}));
const { default: TemplateBrowser } = await import("../../src/components/templates/TemplateBrowser.vue");

/** A template of `area`, the team's unless `creator` names someone. */
const template = (slug, category, creator = "") => ({
  slug, name: slug, tag: "", creator: creator || "the Mercbot team", team: !creator, category, description: `${slug} helps.`
});
// Home has 7 templates, one more than a section shows; Money has 6, exactly a section.
const HOME = ["pantry", "ledger", "sprout", "laundry", "rota", "chores", "garden"].map((slug, at) => template(slug, "home", at === 2 ? "anna" : ""));
const MONEY = ["bills", "budget", "taxes", "savings", "receipts", "pension"].map((slug, at) => template(slug, "money", at === 1 ? "tony" : ""));
const GALLERY = { categories: [{ id: "home", name: "Home" }, { id: "money", name: "Money" }], templates: [...HOME, ...MONEY] };

const slugsOf = (section) => section.rows.map((row) => row.template.slug);

describe("a job area's section under All", () => {
  it("shows an area's first 6 templates, with more to see when it has 7", () => {
    const [home] = galleryView(GALLERY, { chip: "all", query: "" }).sections;
    expect([home.name, slugsOf(home), home.more]).toEqual(["Home", ["pantry", "ledger", "sprout", "laundry", "rota", "chores"], true]);
  });

  it("shows all 6 of an area that has 6, with nothing more to see", () => {
    const [, money] = galleryView(GALLERY, { chip: "all", query: "" }).sections;
    expect([slugsOf(money).length, money.more]).toEqual([6, false]);
  });

  // In a picker, as View all below.
  it("offers View all only on an area with more than it shows", async () => {
    const { html } = await rendered(TemplateBrowser, { picking: true }, (setup) => setup.load());
    const heads = wordsIn(html, /class="mb-tbrowse__section-head"/u);
    expect(heads).toEqual(["Home View all", "Money"]);
  });
});

// Mounted as a picker, whose templates are buttons (the page's are links, which need the app's router): View all is the
// same choice of area there.
describe("View all", () => {
  it("shows every template of its area", async () => {
    const gallery = bareMount(TemplateBrowser, { picking: true });
    await nextTurn();
    gallery.setup.choose("home");
    expect([gallery.setup.chip, gallery.setup.view.sections.map((section) => [section.name, slugsOf(section)])])
      .toEqual(["home", [["Home", HOME.map((entry) => entry.slug)]]]);
    gallery.unmount();
  });

  it("clears the search and scrolls the list back to its top", async () => {
    const gallery = bareMount(TemplateBrowser, { picking: true });
    await nextTurn();
    gallery.setup.query = "garden";
    const list = { scrollTop: 480 };
    gallery.setup.list = list;
    gallery.setup.choose("home");
    expect([gallery.setup.query, list.scrollTop]).toEqual(["", 0]);
    gallery.unmount();
  });
});

describe("the Mercbot team chip", () => {
  it("shows one section, From the Mercbot team, of the team's templates only", () => {
    const { sections } = galleryView(GALLERY, { chip: "team", query: "" });
    expect(sections.map((section) => [section.name, slugsOf(section)])).toEqual([[
      "From the Mercbot team",
      ["pantry", "ledger", "laundry", "rota", "chores", "garden", "bills", "taxes", "savings", "receipts", "pension"]
    ]]);
  });
});
