import { describe, expect, it, vi } from "vitest";
import { buttonNamed, keepsFocus, rendered, textOf } from "./ssrRendered.js";

// A person's first home, made by them as Mercbot first opens (D-295, MercbotFirstHome.vue): its address first, said in
// bold to be for good and shown as JSKIT keeps it, then its name, which can be renamed; Create home makes it there.
// The homes route is a stand-in that records what it was asked and answers the home JSKIT would make.
const stand = vi.hoisted(() => ({ asked: [], answer: null, taken: [] }));
vi.mock("../../src/components/mercbot/homesApi.js", async (original) => ({
  ...(await original()),
  useHomes: () => ({
    addressTaken: async (slug) => stand.taken.includes(slug),
    create: async (name, slug) => {
      stand.asked.push([name, slug]);
      return stand.answer ? stand.answer(name, slug) : { id: "7", slug, name, role: "owner" };
    }
  })
}));
const { default: MercbotFirstHome } = await import("../../src/components/mercbot/MercbotFirstHome.vue");
const { toHomeSlug } = await import("../../src/components/mercbot/homeAddress.js");

/** The screen for someone whose homes are `homes`, after `drive`: its words, HTML, and the homes it said `made`. */
async function screen(drive = () => {}, { homes = [], answer = null, taken = [] } = {}) {
  Object.assign(stand, { asked: [], answer, taken });
  const made = [];
  const shown = await rendered(MercbotFirstHome, { homes, onMade: (home) => made.push(home) }, drive);
  return { ...shown, made, asked: stand.asked };
}

/** What the person types: an address and a name. */
const typed = (address, name) => (setup) => {
  setup.address = address;
  setup.name = name;
};

describe("a person's first home", () => {
  it("asks its address first, saying in bold that it can't be changed, then its name, which can be renamed", async () => {
    const { html, text } = await screen();
    expect(textOf(html.match(/<h1[^>]*>[\s\S]*?<\/h1>/u)[0])).toBe("Make your home");
    const labels = [...html.matchAll(/<label class="v-label v-field-label[^"]*"[^>]*for="([^"]+)">(?:<!--[^>]*-->)*([^<]+)/gu)].map(([, id, words]) => [id, words]);
    expect(labels).toEqual([["mb-first-home-address", "Web address"], ["mb-first-home-name", "Home name"]]);
    expect(html).toMatch(/<p class="mb-home-address__warning"><i class="[^"]*" [^>]*aria-hidden="true"><svg[\s\S]*?<\/i><strong>This web address can't be changed later\.<\/strong><\/p>/u);
    expect(text).toContain("Use lowercase letters, numbers and hyphens.");
    expect(text).toContain("You can rename it any time in Settings.");
    expect(buttonNamed(html, "Create home")).toEqual({ type: "submit", class: "mb-set-pill mb-set-pill--dark mb-first-home__button" });
  });

  it("shows the web address it will be as JSKIT keeps it, while it's typed, on a line of its own with the typed part in bold", async () => {
    const { html, text } = await screen(typed("  The Smiths' HOME!! ", ""));
    // Without https://: this copy's host (none in a test), /w/, then what was typed, in bold.
    expect(html).toMatch(/<p class="mb-home-address__where"><span class="mb-home-address__start">\/w\/<\/span><strong>the-smiths-home<\/strong><\/p>/u);
    expect(text).not.toContain("Use lowercase letters, numbers and hyphens.");
    expect(toHomeSlug(`${"a".repeat(47)} b`), "cut at 48, never ending in a hyphen").toBe("a".repeat(47));
    expect(toHomeSlug("--- !!! ---")).toBe("");
  });

  it("makes the home at the address and with the name typed, then goes there", async () => {
    const { asked, made } = await screen(async (setup) => {
      typed("The Smiths", " Smith family ")(setup);
      await setup.make();
    });
    expect([asked, made]).toEqual([[["Smith family", "the-smiths"]], [{ id: "7", slug: "the-smiths", name: "Smith family", role: "owner" }]]);
  });

  it("refuses an address with nothing to keep, in place, and makes nothing", async () => {
    const { text, asked } = await screen(async (setup) => {
      typed(" !!! ", "Smith family")(setup);
      await setup.make();
    });
    expect([text.includes("A home needs a web address: use letters or numbers."), asked]).toEqual([true, []]);
  });

  it("refuses an address one of the person's homes has, in place, before making anything", async () => {
    const { setup, asked } = await screen(async (state) => {
      typed("Smiths", "Smith family")(state);
      await state.make();
    }, { homes: [{ slug: "smiths" }] });
    expect([setup.addressProblem, asked]).toEqual(["You already have a home at this web address.", []]);
  });

  it("refuses an address another home anywhere has, in place, before making anything", async () => {
    const { setup, asked, made } = await screen(async (state) => {
      typed("Smiths", "Smith family")(state);
      await state.make();
    }, { taken: ["smiths"] });
    expect([setup.addressProblem, asked, made]).toEqual(["Another home has this web address: choose another.", [], []]);
  });

  it("refuses an empty name in place, and makes nothing", async () => {
    const { setup, asked } = await screen(async (state) => {
      typed("smiths", "   ")(state);
      await state.make();
    });
    expect([setup.nameProblem, asked]).toEqual(["A home needs a name.", []]);
  });

  it("says the address the home got when another home had the one asked for, and goes there only with Go to home", async () => {
    const answer = (name) => ({ id: "8", slug: "smiths-2", name, role: "owner" });
    const { html, text, made } = await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      await setup.make();
    }, { answer });
    expect(made).toEqual([]);
    expect(text).toContain("Another home has that web address, so yours is at /w/smiths-2.");
    expect(buttonNamed(html, "Go to home")).not.toBe(null);

    const went = await screen(async (setup) => {
      typed("smiths", "Smith family")(setup);
      await setup.make();
      await setup.make();
    }, { answer });
    expect([went.made, went.asked]).toEqual([[{ id: "8", slug: "smiths-2", name: "Smith family", role: "owner" }], [["Smith family", "smiths"]]]);
  });

  it("says Creating… while the home is made, keeping the button focusable", async () => {
    const { html } = await screen((setup) => {
      typed("smiths", "Smith family")(setup);
      setup.busy = true;
    });
    expect(keepsFocus(buttonNamed(html, "Creating…"))).toEqual(["enabled", "true"]);
  });

  it("says a home that couldn't be made in place, keeping what was typed", async () => {
    const answer = () => { throw Object.assign(new TypeError("Failed to fetch"), { status: 0 }); };
    const { setup, made } = await screen(async (state) => {
      typed("smiths", "Smith family")(state);
      await state.make();
    }, { answer });
    expect([setup.problem, setup.address, setup.name, made]).toEqual(["Your home couldn't be made. Try again.", "smiths", "Smith family", []]);
  });
});
