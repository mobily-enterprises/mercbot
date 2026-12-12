import { describe, expect, it, vi } from "vitest";
import { buttonNamed } from "./ssrRendered.js";
import { pressOf, renderedWithPresses } from "./ssrPresses.js";

// The draft screen's own skill controls (MercbotTemplateDraft.vue, D-98): Add Getting started while the draft has no
// skill for it, Remove this skill on each other skill, and Add a skill until the template has as many skills as it may
// (TEMPLATE_LIMITS.skills, 6). The routes are stand-ins; a draft being changed is given as the screen opens.
vi.mock("../../src/components/mercbot/botsApi.js", () => ({ botsApi: { draftTemplate: () => new Promise(() => {}) } }));
vi.mock("../../src/components/templates/templatesApi.js", () => ({ templatesApi: { gallery: async () => ({ templates: [] }) } }));
const { default: MercbotTemplateDraft } = await import("../../src/components/mercbot/MercbotTemplateDraft.vue");

const skill = (name) => ({ name, description: `What ${name} is for.`, instructions: `- ${name}: step one.` });
const draftWith = (skills) => ({
  tag: "garden",
  description: "Keeps the garden watered.",
  greeting: "Hi {firstName}, I'll keep your garden watered.",
  instructions: "You keep the garden watered. Ask before buying anything.",
  skills
});
/** The screen changing a template with `skills`, after `drive`; its HTML and drawn pills. */
const screen = (skills, drive) => renderedWithPresses(MercbotTemplateDraft, { purpose: "edit", start: draftWith(skills), templateId: "4", saveLabel: "Save" }, { drive });
/** Which of the skill controls the screen offers, and how many Remove this skill. */
const controls = (html) => ({
  addGettingStarted: Boolean(buttonNamed(html, "Add Getting started")),
  addSkill: Boolean(buttonNamed(html, "Add a skill")),
  removes: (html.match(/>Remove this skill</gu) || []).length
});

describe("the draft screen's skill controls", () => {
  it("offer Add Getting started while the draft has no skill for it", async () => {
    const { html } = await screen([skill("Watering")]);
    expect(controls(html)).toEqual({ addGettingStarted: true, addSkill: true, removes: 1 });
  });

  it("add Getting started first among the skills when pressed", async () => {
    const pressed = await screen([skill("Watering")]);
    pressOf(pressed.drawn, "MercbotPill", "Add Getting started")();
    expect(pressed.setup.draft.skills.map((each) => each.name)).toEqual(["Getting started", "Watering"]);
  });

  it("offer Remove this skill on every skill but Getting started", async () => {
    const { html } = await screen([skill("Getting started"), skill("Watering"), skill("Pruning")]);
    expect(controls(html)).toEqual({ addGettingStarted: false, addSkill: true, removes: 2 });
  });

  it("offer Add a skill below the template's six skills, and add an empty one when pressed", async () => {
    const pressed = await screen([skill("Getting started"), skill("Watering"), skill("Pruning"), skill("Mowing"), skill("Planting")]);
    expect(controls(pressed.html)).toEqual({ addGettingStarted: false, addSkill: true, removes: 4 });
    pressOf(pressed.drawn, "MercbotPill", "Add a skill")();
    expect(pressed.setup.draft.skills.at(-1)).toEqual({ name: "", description: "", instructions: "" });
  });

  it("no longer offer Add a skill at the template's six skills", async () => {
    const { html } = await screen([skill("Getting started"), skill("Watering"), skill("Pruning"), skill("Mowing"), skill("Planting"), skill("Composting")]);
    expect(controls(html)).toEqual({ addGettingStarted: false, addSkill: false, removes: 5 });
  });
});
