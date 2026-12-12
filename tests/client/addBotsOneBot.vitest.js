import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOT_PALETTE, ONBOARDING_BLACK } from "../../src/theme/palettes.js";
import { SHAPES } from "../../src/components/mercbot/avatarShapes.js";
import { buttonNamed, rendered } from "./ssrRendered.js";
import { nextTurn } from "./settle.js";

// One bot in Add bots (MercbotNewBotDialog.vue), from a template chosen to Create bot: a bot a person shared, opened from
// its link, is added as it is; a new bot starts in a cloud and a colour no bot of the home has (D-44); Escape on an
// inner screen goes back a step, as Back does; and what Create sends for a home's template and for one of Mercbot's
// library. The routes are stand-ins noting what was asked; the parts with screens of their own render nothing.
const server = vi.hoisted(() => ({ template: null, asked: [] }));
vi.mock("../../src/components/mercbot/botsApi.js", () => ({
  botsApi: {
    homeTemplates: async () => ({ templates: [] }),
    homeTemplate: (id) => (server.asked.push(["home", id]), server.template()),
    suggestBots: () => new Promise(() => {})
  }
}));
vi.mock("../../src/components/templates/templatesApi.js", () => ({
  templatesApi: { template: (slug) => (server.asked.push(["library", slug]), server.template()) }
}));
vi.mock("../../src/components/apps/appsApi.js", () => ({ appsApi: { templates: async () => ({ templates: [] }) } }));
vi.mock("vuetify/components/VDialog", async () => {
  const { defineComponent, h } = await import("vue");
  return { VDialog: defineComponent({ name: "VDialog", setup: (props, { slots }) => () => h("div", { class: "v-dialog" }, slots.default?.()) }) };
});
const none = vi.hoisted(() => ({ default: { render: () => null } }));
vi.mock("../../src/components/templates/TemplateAvatar.vue", () => none);
vi.mock("../../src/components/templates/TemplateBrowser.vue", () => none);
vi.mock("../../src/components/templates/TemplateContents.vue", () => none);
vi.mock("../../src/components/templates/TemplateTested.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotAvatar.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotDescribeBox.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotPlanReview.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTeamScreen.vue", () => none);
vi.mock("../../src/components/mercbot/MercbotTemplateTag.vue", () => none);

const { default: MercbotNewBotDialog } = await import("../../src/components/mercbot/MercbotNewBotDialog.vue");

const addBots = (props, drive) => rendered(MercbotNewBotDialog, { modelValue: true, ...props }, drive);
const CHEF_SHARED = { slug: "shared-chef", name: "Chef", tag: "chef", description: "Cooks.", creator: "Anna", skills: [] };

beforeEach(() => {
  server.asked = [];
  server.template = () => new Promise(() => {});
  // Every random choice is the list's first entry: only a rule that leaves one choice gives another.
  vi.spyOn(Math, "random").mockReturnValue(0);
});
afterEach(() => vi.restoreAllMocks());

describe("a bot a person shared, opened from its link", () => {
  it("says who shared it, not Mercbot, with Add bot in place of Next", async () => {
    server.template = async () => CHEF_SHARED;
    const { html, text } = await addBots({ templateSlug: "shared-chef" }, nextTurn);
    expect(text).toContain("Chef Shared by Anna, not by Mercbot Cooks.");
    expect([Boolean(buttonNamed(html, "Add bot")), Boolean(buttonNamed(html, "Next"))]).toEqual([true, false]);
  });

  it("is added as it is by Add bot: its own name and the link, no look or template", async () => {
    server.template = async () => CHEF_SHARED;
    const created = [];
    await addBots({ templateSlug: "shared-chef", onCreate: (bot) => created.push(bot) }, async (setup) => {
      await nextTurn();
      setup.create();
    });
    expect([server.asked, created]).toEqual([[["library", "shared-chef"]], [{ name: "Chef", link: "shared-chef" }]]);
  });

  it("says Adding… while it is added, and sends nothing more", async () => {
    server.template = async () => CHEF_SHARED;
    const created = [];
    const { html } = await addBots({ templateSlug: "shared-chef", busy: true, onCreate: (bot) => created.push(bot) }, async (setup) => {
      await nextTurn();
      setup.create();
    });
    expect([buttonNamed(html, "Adding…")?.["aria-disabled"], created]).toEqual(["true", []]);
  });
});

describe("a new bot's look", () => {
  // The home's bots, made from `shapes` and `colours` round in turn, as many as the longer list.
  const homeWith = (shapes, colours) => Array.from({ length: Math.max(shapes.length, colours.length) }, (_, index) => ({
    id: String(index + 1), name: `Bot ${index + 1}`, shape: shapes[index % shapes.length], color: colours[index % colours.length]
  }));

  it("starts in the one cloud no bot of the home has", async () => {
    const bots = homeWith(SHAPES.slice(0, -1).map((entry) => entry.id), [BOT_PALETTE[1].color]);
    const { setup } = await addBots({ bots });
    expect(setup.shape).toBe(SHAPES.at(-1).id);
  });

  it("starts in the one colour no bot of the home has, a black bot counting as Black", async () => {
    // Black is taken by the onboarding black, and Brown is written in small letters: Mercbot's last colour is the free one.
    const colours = BOT_PALETTE.slice(0, -1).map((entry) => (entry.name === "Black" ? ONBOARDING_BLACK : entry.name === "Brown" ? entry.color.toLowerCase() : entry.color));
    const bots = homeWith([SHAPES[0].id], colours);
    const { setup } = await addBots({ bots });
    expect(setup.color).toBe(BOT_PALETTE.at(-1).color);
  });
});

describe("Escape in Add bots", () => {
  /** Escape pressed where the focus is, noting whether it was kept from the dialog. */
  function escape(setup) {
    const kept = [];
    setup.onKeydown({ key: "Escape", preventDefault: () => kept.push("default"), stopPropagation: () => kept.push("propagation") });
    return kept;
  }
  const LIBRARY = { slug: "weekly-meal-planner", team: true, name: "Pantry", tag: "meals", description: "Plans the week.", creator: "the Mercbot team", skills: [] };

  it("on a template's name and look, goes back to the template, kept from the dialog, which stays open", async () => {
    server.template = async () => LIBRARY;
    const told = [];
    let seen = null;
    await addBots({ "onUpdate:modelValue": (value) => told.push(value) }, async (setup) => {
      setup.choose({ library: "weekly-meal-planner" });
      await nextTurn();
      setup.toLook();
      seen = [setup.step, escape(setup), setup.step];
    });
    expect([seen, told]).toEqual([["look", ["default", "propagation"], "preview"], []]);
  });

  it("on the General helper's name and look, goes back to One bot", async () => {
    let seen = null;
    await addBots({}, (setup) => {
      setup.choose({ general: true });
      seen = [setup.step, escape(setup), setup.step];
    });
    expect(seen).toEqual(["look", ["default", "propagation"], "pick"]);
  });

  it("on a home template's name and look, goes back to the template", async () => {
    server.template = async () => ({ id: "4", tag: "dinners", description: "Plans dinners.", usedBy: 1, instructions: "Plan the dinners.", skills: [] });
    let seen = null;
    await addBots({}, async (setup) => {
      setup.choose({ home: "4" });
      await nextTurn();
      setup.toLook();
      escape(setup);
      seen = setup.step;
    });
    expect(seen).toBe("preview");
  });

  it("on a template chosen, goes back to One bot", async () => {
    server.template = async () => LIBRARY;
    let seen = null;
    await addBots({}, async (setup) => {
      setup.choose({ library: "weekly-meal-planner" });
      await nextTurn();
      escape(setup);
      seen = setup.step;
    });
    expect(seen).toBe("pick");
  });

  it("on One bot, goes back to the start", async () => {
    let seen = null;
    await addBots({}, async (setup) => {
      await setup.toPicker();
      escape(setup);
      seen = setup.step;
    });
    expect(seen).toBe("start");
  });

  it("on the start, is left to the dialog, untouched", async () => {
    let seen = null;
    await addBots({}, (setup) => {
      seen = [escape(setup), setup.step];
    });
    expect(seen).toEqual([[], "start"]);
  });

  it("while the bot is made, goes nowhere", async () => {
    let seen = null;
    await addBots({ busy: true }, (setup) => {
      setup.choose({ general: true });
      escape(setup);
      seen = setup.step;
    });
    expect(seen).toBe("look");
  });
});

describe("Create bot on a template", () => {
  it("of the home's own: shows it as the home's, then sends it by id with a name no bot of the home has", async () => {
    server.template = async () => ({
      id: "4", tag: "dinners", description: "Plans dinners.", usedBy: 1, instructions: "Plan the dinners.",
      skills: [{ name: "Shopping list", description: "Writes the week's list." }]
    });
    const created = [];
    let look = null;
    const preview = await addBots({ bots: [{ id: "1", name: "Juno", shape: SHAPES[0].id, color: BOT_PALETTE[0].color }] }, async (setup) => {
      setup.choose({ home: "4" });
      await nextTurn();
    });
    expect(preview.text).toContain("dinners Your home's template · used by 1 bot Plans dinners. Its instructions Plan the dinners. Its skills Shopping list Writes the week's list.");
    await addBots({ bots: [{ id: "1", name: "Juno", shape: SHAPES[0].id, color: BOT_PALETTE[0].color }], onCreate: (bot) => created.push(bot) }, async (setup) => {
      setup.choose({ home: "4" });
      await nextTurn();
      setup.toLook();
      look = [setup.shape, setup.color];
      setup.create();
    });
    expect(server.asked).toEqual([["home", "4"], ["home", "4"]]);
    expect(created).toEqual([{ name: "Milo", shape: look[0], color: look[1], template: { home: "4" } }]);
    expect(look).toEqual([SHAPES[1].id, BOT_PALETTE[1].color]);
  });

  it("of Mercbot's library: sends it by its slug, with its own name, cloud and colour", async () => {
    server.template = async () => ({
      slug: "weekly-meal-planner", team: true, name: "Pantry", tag: "meals", description: "Plans the week.", creator: "the Mercbot team",
      shape: SHAPES[3].id, color: BOT_PALETTE[4].color, skills: []
    });
    const created = [];
    await addBots({ onCreate: (bot) => created.push(bot) }, async (setup) => {
      setup.choose({ library: "weekly-meal-planner" });
      await nextTurn();
      setup.toLook();
      setup.create();
    });
    expect(server.asked).toEqual([["library", "weekly-meal-planner"]]);
    expect(created).toEqual([{ name: "Pantry", shape: SHAPES[3].id, color: BOT_PALETTE[4].color, template: { library: "weekly-meal-planner" } }]);
  });
});
