import { beforeEach, describe, expect, it, vi } from "vitest";
import { bareMount } from "./bareMount.js";
import { nextTurn } from "./settle.js";
import { h } from "vue";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// What a team template's page adds (TemplatePage.vue, D-43, D-79): only the Mercbot team's templates show the tested
// badge, and only once their check passed, and under it, to someone signed in, the parts a copy built on Mercbot adds (extensions.js templateParts), each
// only when its own check says it is for them, a check that fails counting as no. The template's route, the page's
// address, who is signed in and the copy's parts are stand-ins. Which parts the page keeps is read from the page mounted
// with its whole life (its watcher asks the checks); how one is drawn, from the page as the server renders it.
const world = vi.hoisted(() => ({ authenticated: true, template: null, parts: [] }));
vi.mock("vue-router", async () => {
  const { h } = await import("vue");
  return {
    useRoute: () => ({ params: { slug: "weekly-meal-planner" } }),
    RouterLink: { props: ["to"], setup: (_props, { slots }) => () => h("a", slots.default?.()) }
  };
});
vi.mock("@jskit-ai/shell-web/client/navigation/usePaths", () => ({ usePaths: () => ({ page: (path) => path }) }));
vi.mock("@jskit-ai/shell-web/client/composables/useShellAppBar", () => ({ useShellAppBar: () => {} }));
vi.mock("@jskit-ai/shell-web/client/components/ShellUpButton", () => ({ default: { render: () => null } }));
vi.mock("@jskit-ai/auth-web/client", () => ({ useAuthStore: () => ({ authenticated: world.authenticated }) }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: async (slug) => ({ ...world.template, slug }) },
  testedBadge: () => "Tested Nov 30, 2026",
  testedMeaning: () => ""
}));
vi.mock("../../src/components/mercbot/extensions.js", async (importOriginal) => {
  const { default: extensions } = await importOriginal();
  return { default: new Proxy(extensions, { get: (target, name) => (name === "templateParts" ? world.parts : target[name]) }) };
});
const { default: TemplatePage } = await import("../../src/components/templates/TemplatePage.vue");

/** A part a copy adds, drawn as its name and the template it is given; `visible` is its own check, if it has one. */
const part = (name, visible) => ({
  name,
  component: { props: ["template"], setup: (props) => () => h("aside", { "data-part": "" }, `${name} for ${props.template.slug}`) },
  ...(visible ? { visible } : {})
});
const PANTRY = { name: "Pantry", tag: "Meal planner", creator: "the Mercbot team", description: "Plans the week's dinners.", team: true, tested: "2026-11-30", color: "#2E7D32", shape: "cloud", skills: [], routines: [], apps: [] };

beforeEach(() => {
  Object.assign(world, {
    authenticated: true,
    template: PANTRY,
    parts: [
      part("Pricing", async () => true),
      part("Reviews", async () => false),
      part("Partners", async () => { throw new Error("Request failed with status 503."); }),
      part("Support")
    ]
  });
});

/** The parts the page for weekly-meal-planner keeps, once it is read and the parts' checks have answered. */
async function partsKept() {
  const page = bareMount(TemplatePage);
  await nextTurn();
  const kept = page.setup.parts.map((entry) => entry.name);
  page.unmount();
  return kept;
}

/** How many tested badges the page for weekly-meal-planner shows. */
async function badges() {
  const { html } = await rendered(TemplatePage, {}, (setup) => setup.load());
  return elements(html, /data-tested-badge/u).length;
}

describe("a team template's page, to someone signed in", () => {
  it("adds each part a copy adds whose check says it is for them, and each with no check", async () => {
    expect(await partsKept()).toEqual(["Pricing", "Support"]);
  });

  it("draws each part it adds under the badge, given the template", async () => {
    const { html } = await rendered(TemplatePage, {}, async (setup) => {
      await setup.load();
      setup.parts = [world.parts[0]];
    });
    expect(wordsIn(html, /data-part/u)).toEqual(["Pricing for weekly-meal-planner"]);
  });

  it("shows the tested badge once its check passed", async () => {
    expect(await badges()).toBe(1);
  });

  it("shows no badge while its check hasn't passed", async () => {
    world.template = { ...PANTRY, tested: null };
    expect(await badges()).toBe(0);
  });
});

describe("a team template's page, to someone signed out", () => {
  it("adds none of the parts a copy adds", async () => {
    world.authenticated = false;
    expect(await partsKept()).toEqual([]);
  });
});

describe("a person's shared template's page", () => {
  it("adds none of the parts a copy adds, even to someone signed in", async () => {
    world.template = { ...PANTRY, team: false, creator: "anna" };
    expect(await partsKept()).toEqual([]);
  });

  it("shows no tested badge", async () => {
    world.template = { ...PANTRY, team: false, creator: "anna" };
    expect(await badges()).toBe(0);
  });
});
