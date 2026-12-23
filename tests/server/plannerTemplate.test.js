import assert from "node:assert/strict";
import test from "node:test";
import { templateChipOf, templateOf } from "../../packages/bots/src/server/botTemplate.js";
import { buildTools } from "../../packages/bots/src/server/botTools.js";
import { GALLERY, LIBRARY, checkLibrary, checkTemplate } from "../../packages/bots/src/server/templates.js";
import { TEAMS, checkTeams } from "../../packages/bots/src/server/teams.js";
import { turnDoubles } from "../support/botDoubles.mjs";

// One Planner (D-212, the owner, 2 Dec 2026: "ONE planner bot whose job is to look after a calendar"): Planner is the
// gallery's bot that changes calendars, Kitbag is folded into it, and every other bot reads calendars but hands event
// changes to Planner.

const words = (template) => [template.instructions, ...template.skills.map((skill) => skill.instructions)].join("\n");

// The seventeen templates D-212 changed to hand event changes to Planner, each with its change line.
const HANDING_OVER = [
  "appointment-bookings", "customer-follow-up", "deal-follow-ups", "family-chores-rota", "habit-tracker", "meeting-recap-writer",
  "new-starter-onboarding", "on-call-handover", "recruiting-coordinator", "renewal-watch", "sales-call-prep", "school-admin-helper",
  "social-post-calendar", "supplier-contract-tracker", "time-off-tracker", "website-enquiries", "weekly-meal-planner"
];

test("the gallery offers Planner and no longer Kitbag, which Planner took over", () => {
  assert.deepEqual(GALLERY.filter((template) => ["planner", "kids-activities-planner"].includes(template.slug)).map((template) => template.slug), ["planner"]);
  assert.equal(LIBRARY.get("kids-activities-planner").replacedBy, "planner");
});

test("a bot made on Kitbag keeps working: the library still gives it Kitbag's template and chip", async () => {
  const template = await templateOf({ name: "Kitbag", library_template: "kids-activities-planner" }, null, {});
  assert.deepEqual([template.source, template.slug, template.tag, template.name], ["library", "kids-activities-planner", "kids", "Kitbag"]);
  assert.deepEqual(templateChipOf({ library_template: "kids-activities-planner" }), {
    tag: "kids",
    source: "library",
    description: LIBRARY.get("kids-activities-planner").description
  });
});

test("Busy household has Planner in Kitbag's place", () => {
  assert.deepEqual(TEAMS.find((team) => team.id === "family-home").templates, [
    "family-chores-rota", "weekly-meal-planner", "planner", "school-admin-helper", "household-bills-tracker", "home-maintenance-log"
  ]);
});

test("a team naming a template another took over is refused when Mercbot starts", () => {
  const household = TEAMS.find((team) => team.id === "family-home");
  assert.throws(
    () => checkTeams([{ ...household, templates: ["kids-activities-planner"] }]),
    { message: "Bot teams (bot-templates/teams.json): family-home: no template \"kids-activities-planner\" in the library" }
  );
});

test("a template another took over names it by its slug", () => {
  const planner = LIBRARY.get("planner");
  assert.throws(() => checkTemplate({ ...planner, slug: "old-planner", tag: "oldplan", replacedBy: "Planner!" }), /replacedBy: the slug of the template that took it over/u);
});

test("a template another took over names one in the gallery, never a missing one or one itself taken over", () => {
  const planner = LIBRARY.get("planner");
  const old = { ...planner, slug: "old-planner", tag: "oldplan" };
  assert.throws(() => checkLibrary([planner, { ...old, replacedBy: "no-such-bot" }]), { message: "Bot template old-planner: replacedBy names none of Mercbot's templates." });
  const older = { ...planner, slug: "older-planner", tag: "olderplan", replacedBy: "old-planner" };
  assert.throws(() => checkLibrary([planner, { ...old, replacedBy: "planner" }, older]), { message: "Bot template older-planner: replacedBy names none of Mercbot's templates." });
  assert.throws(() => checkLibrary([{ ...old, replacedBy: "old-planner" }]), { message: "Bot template old-planner: replacedBy names none of Mercbot's templates." }, "nor itself");
});

test("every other bot that changed hands event changes to Planner with message_bot, offering Planner when the home has none", () => {
  const handOver = /Changing the calendar is Planner's job: when the person wants an event added[^.]*, ask Planner with message_bot, which makes the change and answers them; if the home has no Planner, offer to add it, and make the change yourself only if they ask you to\./u;
  assert.deepEqual(GALLERY.filter((template) => handOver.test(words(template))).map((template) => template.slug), HANDING_OVER);
  // Only the bots whose own job spots clashes say so (templatesWords.test.js: "a bot's changes line says it reads
  // calendars to spot clashes only when its job spots clashes").
  const spotsClashes = new Set(["appointment-bookings", "school-admin-helper", "time-off-tracker"]);
  // Its changes line from that day, which a later change goes above.
  for (const slug of HANDING_OVER) {
    assert.deepEqual(LIBRARY.get(slug).changes.find((change) => change.text.startsWith("Hands calendar changes to Planner")), {
      date: "2026-12-02",
      text: `Hands calendar changes to Planner, the home's one bot that adds, moves and removes events; it still reads calendars${spotsClashes.has(slug) ? " to spot clashes" : ""}.`
    }, slug);
  }
});

test("no other bot in the gallery, nor Kitbag, adds, moves or removes events itself when asked", () => {
  // The old way, a bot adding or changing events itself when asked.
  const ownChanges = /\b(?:add|create|move|delete|remove|cancel)\w*\b[^.]{0,80}\b(?:event|invitation|reminder)s?\b[^.]{0,80}\bonly (?:when|if)\b/iu;
  for (const template of [...GALLERY, LIBRARY.get("kids-activities-planner")].filter((entry) => entry.slug !== "planner")) {
    const sentences = words(template).split(/(?<=[.!?])\s+/u).filter((sentence) => !sentence.includes("Planner"));
    for (const sentence of sentences) assert.doesNotMatch(sentence, ownChanges, template.name);
  }
});

// Kitbag, folded into Planner, still runs in the homes that have it (its template retired, never offered for new bots):
// it hands event changes to Planner as every other bot does, and never changes the calendar itself when asked.
test("Kitbag hands event changes to Planner, as every other bot does", () => {
  const kitbag = LIBRARY.get("kids-activities-planner");
  const handOver = /Changing the calendar is Planner's job: when the person wants an event added[^.]*, ask Planner with message_bot, which makes the change and answers them; if the home has no Planner, offer to add it, and make the change yourself only if they ask you to\./u;
  assert.match(words(kitbag), handOver);
  assert.equal(words(kitbag).includes("Add, move or remove calendar events only when the person asks for exactly that"), false);
});

test("Planner changes events with the calendar tools", () => {
  assert.match(words(LIBRARY.get("planner")), /add_calendar_event, change_calendar_event or delete_calendar_event/u);
});

// Other bots hand event changes to Planner with message_bot (D-212), and a hand-off is worked outside the Calendar app's
// chat, as Planner's own chat is: there it has no app_call, which an app's bot has only in its chat inside its app
// (D-164). A Calendar app event, linked or not, changes as a record, its calendar first (D-253, write-through).
test("Planner changes a Calendar app event with tools it has in a hand-off and its own chat, never only app_call", () => {
  // Planner (bot 3) in its private chat 5 with person 7 of home 1, a chat no app holds.
  const { tools } = buildTools(turnDoubles({
    approvals: {},
    computer: null,
    seat: { id: "3", workspace_id: "1", user_id: "7", chat_id: "5", chat_bot_id: "11", chat: { id: "5", kind: "private" } }
  }));
  const offered = new Set(Object.values(tools).map((tool) => tool.id));
  assert.equal(offered.has("app_call"), false, "outside its app's chat a bot has no app_call (D-164)");
  const change = LIBRARY.get("planner").skills.find((skill) => skill.name === "Change the calendar").instructions;
  const named = [...new Set(change.match(/\b[a-z]+(?:_[a-z]+)+\b/gu))];
  assert.deepEqual(named.filter((id) => !offered.has(id)), [], "every tool Change the calendar names is one Planner has there");
  assert.match(change, /\bdata_update\b/u, "a Calendar app event changes as a record");
});
