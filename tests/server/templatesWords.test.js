import assert from "node:assert/strict";
import test from "node:test";
import { buildBuilderTemplateTools } from "../../packages/bots/src/server/builderTemplateTools.js";
import { LIBRARY } from "../../packages/bots/src/server/templates.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";

// The words ready-made bots and BotApps give people (the User experience pass): a bot sends the person to the place in
// Mercbot that does what it asks, by the name that place has on screen (Connect apps; BotApp Center, under Get BotApps;
// My data), and a BotApp's labels name what they do, one name for each thing.

/** Everything a bot template tells its bot: its job, every skill and every routine. */
const wordsOf = (slug) => {
  const template = LIBRARY.get(slug);
  return [template.instructions, ...template.skills.flatMap((skill) => [skill.description, skill.instructions]), ...template.routines.map((routine) => routine.what)].join("\n");
};
const app = (key) => __testables.TEMPLATES.find((template) => template.key === key);
/** Every object in a BotApp's definition, wherever it sits. */
const partsOf = (value, found = []) => {
  if (Array.isArray(value)) value.forEach((entry) => partsOf(entry, found));
  else if (value && typeof value === "object") {
    found.push(value);
    Object.values(value).forEach((entry) => partsOf(entry, found));
  }
  return found;
};

test("Bisect, Mile Marker, Sieve and Patchwork send the person to Connect apps when GitHub isn't connected", () => {
  for (const slug of ["failed-build-investigator", "release-notes-writer", "bug-triage-helper", "pull-request-digest"]) {
    const words = wordsOf(slug);
    assert.doesNotMatch(words, /explain how to connect it/u, `${slug}: names the place, not "explain how"`);
    assert.equal(words.match(/say they can connect it in Connect apps/gu)?.length, 2, `${slug}: its job and its Getting started both say where`);
  }
});

test("Slotwise, Porchlight, Restock and Leeway say their BotApp is added from BotApp Center, under Get BotApps", () => {
  for (const [slug, times] of [["appointment-bookings", 2], ["website-enquiries", 2], ["shop-stock-keeper", 1], ["time-off-tracker", 1]]) {
    const words = wordsOf(slug);
    assert.equal(words.match(/an owner or admin can add (?:it|one) from BotApp Center, under Get BotApps/gu)?.length, times, `${slug}: every time it says an app can be added, it says where`);
    assert.doesNotMatch(words, /An owner or admin sets that app up/u, slug);
  }
});

test("Leeway names the Leave requests app as the app does, and says where its table is made private: My data", () => {
  const words = wordsOf("time-off-tracker");
  assert.doesNotMatch(words, /leave requests app/u, "the app's name, Leave requests, with its capital");
  assert.equal(words.match(/Leave requests app/gu)?.length, 2);
  assert.ok(words.includes("(BotApp Center → My data → Leave requests → Who can see it)"), "the way there as BotApp Center has it");
});

test("Staff records says everyone sees private details until they're made private, and where: App details → Data", () => {
  const texts = partsOf(app("staff").definition.screens).filter((part) => part.type === "text").map((part) => part.value);
  const where = "App details → Data → Staff private details";
  assert.ok(texts.includes(`Everyone sees salaries and HR notes until an owner or admin makes them private in ${where}.`), "on Private");
  assert.ok(texts.includes(`Everyone in the home sees these until an owner or admin makes them private in ${where}.`), "on a person's page");
  assert.ok(!texts.some((text) => /Data tab|\(Data →/u.test(text)), "no place named only Data");
});

// A record's buttons sit in its bar and its ⋮ menu, where a bare state ("Won", "Bought", "Resolved") reads as what the
// record is, not what the button does: each says what it does, a status one "Mark as …", as the second templates
// chunk's apps say theirs (appsTemplates.test.js). These are the ready-made apps of the first templates chunk.
const MINE = ["budget", "chores", "crm", "event_signups", "expenses", "feedback", "gift_ideas", "helpdesk", "home_maintenance", "incidents", "journal",
  "meal_planner", "pet_care", "plants", "pocket_money", "policies", "projects", "purchase_requests", "reading_list", "recipes", "room_bookings",
  "shopping_list", "staff", "study", "subscriptions", "timesheets", "training", "workouts"];
/** A definition's record buttons, each with the fixed values its steps set. */
const actionsIn = (definition) =>
  partsOf(definition).flatMap((part) => (Array.isArray(part.actions) ? part.actions : [])).map((action) => ({
    label: action.label,
    sets: partsOf(action.do || []).flatMap((step) => (step.set && typeof step.set === "object" ? Object.values(step.set) : [])).filter((value) => typeof value === "string" && !value.startsWith("="))
  }));

test("a ready-made app's record buttons say what they do, never the bare state they set, marking as Mark as", () => {
  for (const key of MINE) {
    for (const { label, sets } of actionsIn(app(key).definition)) {
      assert.ok(!sets.some((value) => value.toLowerCase() === label.toLowerCase()), `${key}: "${label}" is the state it sets`);
      assert.doesNotMatch(label, /^Mark (?!as )|^Cancel it$|^(?:Paid|Renewed|Reviewed|Watered|Favourite|Cancelled it|Started again)$/u, `${key}: "${label}"`);
    }
  }
});

/** The labels of a ready-made app's screen's record buttons. */
const actionLabels = (key, screen) => actionsIn(app(key).definition.screens[screen]).map((action) => action.label);

test("a lead's and a deal's buttons mark them, and an event's page cancels it with Cancel event", () => {
  assert.deepEqual(actionLabels("crm", "lead"), ["Mark as qualified", "Mark as customer", "Mark as lost"]);
  assert.deepEqual(actionLabels("crm", "deal"), ["Mark as proposal sent", "Mark as won", "Mark as lost"]);
  assert.deepEqual(actionLabels("event_signups", "event"), ["Confirm", "Cancel event"]);
  assert.deepEqual(actionLabels("event_signups", "signup"), ["Mark as going", "Move to the waiting list"]);
});

test("Reading list's Find a book searches the books waiting to be read, the list that grows", () => {
  const template = app("reading_list");
  const shelf = expandApp(template.definition, template.tables).screens.shelf;
  const search = shelf.content.findIndex((part) => part.type === "input" && part.label === "Find a book");
  assert.ok(search >= 0, "the shelf has its search");
  const searched = shelf.content[search + 1];
  const where = shelf.data[searched.rows.replace(/^=data\./u, "")].where;
  assert.ok(where.includes('status == "Want to read"') && where.includes(shelf.content[search].bind), `the list under it is Want to read, searched: ${where}`);
  assert.equal(shelf.content[search - 1].value, "Want to read", "under that list's heading");
});

// A bot's changes line says what it does: "it still reads calendars to spot clashes" only for a bot whose job spots
// clashes (Slotwise, Satchel, Leeway); the others hand calendar changes to Planner and read calendars for their own work.
test("a bot's changes line says it reads calendars to spot clashes only when its job spots clashes", () => {
  const handing = [];
  for (const template of LIBRARY.values()) {
    const line = (template.changes || []).find((change) => /^Hands calendar changes to Planner/u.test(change.text));
    if (!line) continue;
    const spots = /\bclash/iu.test(wordsOf(template.slug));
    handing.push(template.slug);
    assert.equal(line.text, spots
      ? "Hands calendar changes to Planner, the home's one bot that adds, moves and removes events; it still reads calendars to spot clashes."
      : "Hands calendar changes to Planner, the home's one bot that adds, moves and removes events; it still reads calendars.", template.slug);
  }
  assert.equal(handing.length, 17, "every bot that handed its calendar changes to Planner");
});

// The Builder tells an owner where an app's template update is by the names on screen: Has updates! in BotApp Center.
test("the Builder's template check sends an owner to Has updates! in BotApp Center, never App Center", () => {
  const { templateCheck } = buildBuilderTemplateTools({ apps: {}, call: {}, ctx: async () => ({}), failed: (error) => ({ error: error.message }), after: [] });
  assert.doesNotMatch(templateCheck.description, /(?<!Bot)App Center/u);
  assert.match(templateCheck.description, /takes its update with Has updates! in BotApp Center\./u);
});

// The Builder says which bots a template comes with by their library names (D-148), all of them when it has several
// (D-297), as its card does: "Chorus and Planner".
test("the Builder's template list says every bot a template comes with, by name, joined as the card joins them", async () => {
  const summary = (key, bots) => ({ key, name: key, description: "", audiences: [], tables: [], needs: null, bot: bots[0] || null, bots });
  const templateSummaries = () => [summary("one", ["planner"]), summary("two", ["social-post-calendar", "planner"]), summary("three", ["coach", "learner", "planner"]), summary("none", [])];
  const { templateList } = buildBuilderTemplateTools({ apps: { templateSummaries }, call: {}, ctx: async () => ({}), failed: (error) => ({ error: error.message }), after: [] });
  const { templates } = await templateList.execute({}, {});
  const names = ["planner", "social-post-calendar", "coach", "learner"].map((slug) => LIBRARY.get(slug).name);
  assert.deepEqual(templates.map((entry) => entry.comesWith), [names[0], `${names[1]} and ${names[0]}`, `${names[2]}, ${names[3]} and ${names[0]}`, undefined]);
});
