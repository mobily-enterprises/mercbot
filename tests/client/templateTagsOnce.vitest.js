import { describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";

// The template gallery's tags (TemplateBrowser.vue, Speed pass R-4): each template's tag object is made once for the
// gallery the browser read, so pointing at a template, which draws the browser again, hands each MercbotTemplateTag the
// same object and no tag is drawn again. The gallery is a stand-in of two templates.
const GALLERY = {
  categories: [{ id: "home", name: "Home" }],
  templates: [
    { slug: "weekly-meal-planner", name: "Pantry", tag: "meals", creator: "Mercbot", description: "Plans the week's dinners.", category: "home" },
    { slug: "bill-tracker", name: "Ledger", tag: "bills", creator: "Mercbot", description: "Keeps the bills paid.", category: "home" }
  ]
};
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { gallery: async () => GALLERY },
  testedBadge: () => "Not tested yet",
  testedMeaning: () => ""
}));
const { default: TemplateBrowser } = await import("../../src/components/templates/TemplateBrowser.vue");

describe("the template gallery's tags", () => {
  it("are made once for each template, 2 objects for 2 templates however often the browser draws them", () => {
    const { setup, unmount } = bareMount(TemplateBrowser);
    const made = new Set();
    for (let drawing = 0; drawing < 3; drawing += 1) for (const template of GALLERY.templates) made.add(setup.tagOf(template));
    expect(made.size).toBe(2);
    expect([...made].map((tag) => tag.template.tag)).toEqual(["meals", "bills"]);
    unmount();
  });
});
