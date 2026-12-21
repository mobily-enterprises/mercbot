import { describe, expect, it } from "vitest";
import TemplateContents from "../../src/components/templates/TemplateContents.vue";
import { elements, rendered, wordsIn } from "./ssrRendered.js";

// Everything a template gives a bot (TemplateContents.vue, D-43): on its page a menu picks one part, shown alone; in the
// preview before Add bot (`all`) every part shows. A part the template has nothing of says so in its own words.

// A template with nothing of its own: no instructions, skills, routines or connected apps.
const BARE = { slug: "blank", name: "Blank", instructions: "", skills: [], routines: [], apps: [] };
const FULL = {
  slug: "weekly-meal-planner",
  name: "Pantry",
  instructions: "Plan the week's dinners.\n\nAsk before buying anything.",
  skills: [{ name: "Shopping list", description: "From the week's plan.", steps: "List what each dinner needs." }],
  routines: [{ name: "Sunday plan", when: "Sundays at 10:00", what: "Plans the week's dinners." }],
  apps: [{ id: "google-calendar", name: "Google Calendar", logoImage: "https://example.com/calendar.svg" }]
};

/** Each panel shown, as [its name, its words]. */
const panelsOf = (html) => elements(html, /class="mb-tcontents__panel"/u).map((panel, at) => [panel["aria-label"], wordsIn(html, /class="mb-tcontents__panel"/u)[at]]);
/** The menu's parts, as [their name, aria-pressed]. */
const menuOf = (html) => elements(html, /class="mb-tcontents__item"/u).map((item, at) => [wordsIn(html, /class="mb-tcontents__item-name"/u)[at], item["aria-pressed"]]);

describe("a template's parts on its page", () => {
  it("shows its instructions first, alone, the menu saying so", async () => {
    const { html } = await rendered(TemplateContents, { template: FULL });
    expect([menuOf(html), panelsOf(html)]).toEqual([
      [["Instructions", "true"], ["Skills", "false"], ["Routines", "false"], ["Connected accounts", "false"]],
      [["Instructions", "Plan the week's dinners. Ask before buying anything."]]
    ]);
  });

  it("shows only the part chosen in the menu, the menu saying which", async () => {
    const { html } = await rendered(TemplateContents, { template: FULL }, (setup) => { setup.chosen = "skills"; });
    expect([menuOf(html).map(([, pressed]) => pressed), panelsOf(html)]).toEqual([
      ["false", "true", "false", "false"],
      [["Skills", "Shopping list From the week's plan. List what each dinner needs."]]
    ]);
  });
});

describe("a template's parts it has nothing of", () => {
  it("says no instructions are only what every Mercbot bot knows", async () => {
    const { html } = await rendered(TemplateContents, { template: BARE });
    expect(panelsOf(html)).toEqual([["Instructions", "Only what every Mercbot bot knows."]]);
  });

  it("says it has no skills of its own", async () => {
    const { html } = await rendered(TemplateContents, { template: BARE }, (setup) => { setup.chosen = "skills"; });
    expect(panelsOf(html)).toEqual([["Skills", "No skills of its own."]]);
  });

  it("says with no routines it only works when asked", async () => {
    const { html } = await rendered(TemplateContents, { template: BARE }, (setup) => { setup.chosen = "routines"; });
    expect(panelsOf(html)).toEqual([["Routines", "No routines. It only works when you ask."]]);
  });

  it("says it needs no connected accounts", async () => {
    const { html } = await rendered(TemplateContents, { template: BARE }, (setup) => { setup.chosen = "apps"; });
    expect(panelsOf(html)).toEqual([["Connected accounts", "It doesn't need any connected accounts."]]);
  });
});

describe("a template's routines and apps", () => {
  it("says its routines start paused, only when the person says so", async () => {
    const { html } = await rendered(TemplateContents, { template: FULL }, (setup) => { setup.chosen = "routines"; });
    expect(panelsOf(html)).toEqual([["Routines", "Sunday plan Sundays at 10:00 Plans the week's dinners. It sets these up during its first conversation, paused, and starts them only when you say so."]]);
  });

  it("says its connected accounts are all optional, used once connected", async () => {
    const { html } = await rendered(TemplateContents, { template: FULL }, (setup) => { setup.chosen = "apps"; });
    expect(panelsOf(html)).toEqual([["Connected accounts", "Google Calendar All optional: it uses them only once you've connected them in Connect accounts."]]);
  });
});

describe("a template's parts in the preview before Add bot", () => {
  it("shows every part, each under its heading, with no menu", async () => {
    const { html } = await rendered(TemplateContents, { template: BARE, all: true });
    expect([menuOf(html), panelsOf(html)]).toEqual([[], [
      ["Instructions", "Instructions What it's told to do Only what every Mercbot bot knows."],
      ["Skills", "Skills Playbooks it can run No skills of its own."],
      ["Routines", "Routines Jobs it runs on its own No routines. It only works when you ask."],
      ["Connected accounts", "Connected accounts What it can use It doesn't need any connected accounts."]
    ]]);
  });
});
