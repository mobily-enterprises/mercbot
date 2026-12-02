import assert from "node:assert/strict";
import test from "node:test";
import { GALLERY, LIBRARY, checkTemplate } from "../../packages/bots/src/server/templates.js";
import { TEAMS } from "../../packages/bots/src/server/teams.js";

// One Planner (D-212, the owner, 2 Dec 2026: "ONE planner bot whose job is to look after a calendar"): Planner is the
// gallery's bot that changes calendars, Kitbag is folded into it, and every other bot reads calendars but hands event
// changes to Planner.

const words = (template) => [template.instructions, ...template.skills.map((skill) => skill.instructions)].join("\n");

test("the gallery offers Planner and no longer Kitbag, whose bots keep working", () => {
  const slugs = GALLERY.map((template) => template.slug);
  assert.ok(slugs.includes("planner"));
  assert.ok(!slugs.includes("kids-activities-planner"), "no new Kitbag bots");
  assert.equal(LIBRARY.get("kids-activities-planner")?.replacedBy, "planner", "an existing Kitbag bot still finds its template");
  const household = TEAMS.find((team) => team.id === "family-home");
  assert.ok(household.templates.includes("planner") && !household.templates.includes("kids-activities-planner"));
});

test("a template another took over names it by its slug", () => {
  const planner = LIBRARY.get("planner");
  assert.throws(() => checkTemplate({ ...planner, slug: "old-planner", tag: "oldplan", replacedBy: "Planner!" }), /replacedBy: the slug of the template that took it over/u);
});

test("only Planner changes calendars: every other bot that reads one hands event changes to Planner", () => {
  const others = GALLERY.filter((template) => template.slug !== "planner");
  // The old way, a bot adding or changing events itself when asked.
  const ownChanges = /\b(?:add|create|move|delete|remove|cancel)\w*\b[^.]{0,80}\b(?:event|invitation|reminder)s?\b[^.]{0,80}\bonly (?:when|if)\b/iu;
  for (const template of others) {
    const sentences = words(template).split(/(?<=[.!?])\s+/u).filter((sentence) => !sentence.includes("Planner"));
    for (const sentence of sentences) assert.doesNotMatch(sentence, ownChanges, template.name);
    if (/If (?:a|Google) calendar (?:is connected|or Outlook)/u.test(words(template))) assert.match(words(template), /Changing the calendar is Planner's job/u, template.name);
  }
  assert.match(words(LIBRARY.get("planner")), /add_calendar_event, change_calendar_event or delete_calendar_event/u);
});
