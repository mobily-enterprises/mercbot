import { describe, expect, it, vi } from "vitest";
import { buttonNamed, elements, rendered, wordsIn } from "./ssrRendered.js";

// Add bots' A ready-made set (D-105, D-109): a set's bot archived in the home (D-108) says so and isn't added; Back
// returns from a set to the list of sets, and from the list leaves the screen, but does nothing while bots are being
// added; and the list offers to have a set made to fit. The routes are stand-ins answering a set of two bots, one of
// them archived in this home.
const FAMILY = {
  id: "family",
  name: "Busy family",
  description: "Meals, school and the house.",
  bots: [
    { slug: "chef", name: "Chef", color: "#E65100", shape: "cloud", tag: "meals", description: "Plans the week's meals.", inHome: true, archivedInHome: true },
    { slug: "tutor", name: "Tutor", color: "#2E7D32", shape: "storm", tag: "school", description: "Helps with homework.", inHome: false }
  ]
};
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => ({ teams: [], templates: [] }) } }));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({}) } }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { team: async () => FAMILY } }));
const { default: MercbotTeamScreen } = await import("../../src/components/mercbot/MercbotTeamScreen.vue");

/** The screen, with what it told its page: each `back` and each team it set. */
async function teamScreen(props, drive = () => {}) {
  const told = [];
  const shown = await rendered(MercbotTeamScreen, { ...props, onBack: () => told.push("back"), "onUpdate:team": (team) => told.push(`team "${team}"`) }, drive);
  return { ...shown, told };
}

describe("a set's bot archived in this home", () => {
  it("says it's archived in this home, and its box is named so", async () => {
    const { html } = await teamScreen({ team: "family" }, (setup) => setup.loadTeam("family"));
    expect(wordsIn(html, /class="mb-team__in"/u)).toEqual(["Archived in this home"]);
    expect(elements(html, /<input[^>]*type="checkbox"/u).map((box) => [box["aria-label"], "disabled" in box]))
      .toEqual([["Chef, archived in this home", true], ["Add Tutor", false]]);
  });
});

describe("Back on Add bots' sets", () => {
  it("returns from a set to the list of sets", async () => {
    const { told } = await teamScreen({ team: "family" }, async (setup) => {
      await setup.loadTeam("family");
      setup.back();
    });
    expect(told).toEqual(['team ""']);
  });

  it("leaves the screen from the list of sets", async () => {
    const { told } = await teamScreen({}, (setup) => setup.back());
    expect(told).toEqual(["back"]);
  });

  it("does nothing while the set's bots are being added", async () => {
    const { told } = await teamScreen({ team: "family", busy: true }, async (setup) => {
      await setup.loadTeam("family");
      setup.back();
    });
    expect(told).toEqual([]);
  });
});

describe("the list of sets", () => {
  it("offers to have one made to fit, before the sets", async () => {
    const { html } = await teamScreen({}, (setup) => setup.loadTeams());
    expect(buttonNamed(html, "Want one made to fit? Describe what you need")).toEqual({ type: "button", class: "mb-team__describe" });
  });
});
