import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What the ready-made apps say in the states a person meets past a demonstration's good data (the quality pass, 3 Dec
// 2026): a list emptied by finishing everything in it, a setting left empty, an action already done today, a number
// that doesn't come out round, a course whose writing failed and a first shop run before any shop.
const { TEMPLATES } = __testables;
const definitionOf = (key) => TEMPLATES.find((template) => template.key === key).definition;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(definitionOf(key).screens[screen].content).find(found);
const said = (key, formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, withNamedFormulas(definitionOf(key).formulas, null));

test("a list that hides what's finished says nothing is waiting, never that nothing was added yet", () => {
  const empty = (key, screen, from) => partOf(key, screen, (part) => part.type === "records" && part.from === from && part.where).empty;
  assert.equal(empty("feedback", "inbox", "feedback"), "Nothing new to read: share the public page, and what customers send shows here.");
  assert.equal(empty("gift_ideas", "gifts", "gifts"), "No gifts to get: add an idea for someone in your contacts.");
  assert.equal(empty("subscriptions", "subscriptions", "subscriptions"), "No subscriptions running: add each one with the button.");
});

test("Customer feedback without a topic starts its line with the name, never a dot", () => {
  const { overline } = partOf("feedback", "inbox", (part) => part.from === "feedback");
  assert.deepEqual([said("feedback", overline, { row: { about: "", name: "Ann" } }), said("feedback", overline, { row: { about: "Service", name: "Ann" } }), said("feedback", overline, { row: { about: "Service", name: "" } })], ["Ann", "Service · Ann", "Service"]);
});

test("Pet care's line for a pet without a species starts with its breed, never a dot", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const line = (species, breed) => said("pet_care", "=pet_line(row.species, row.breed, row.birthday)", { row: { species, breed, birthday: "" } });
  assert.deepEqual([line("", "Labrador"), line("Dog", "Labrador"), line("Dog", ""), line("", "")], ["Labrador", "Dog · Labrador", "Dog", ""]);
});

test("Policies' Mark as reviewed says to set how often a policy is reviewed when it isn't set, as its next review stays", () => {
  const reviewed = partOf("policies", "policy", (part) => part.type === "record").actions.find((action) => action.label === "Mark as reviewed");
  const words = (months) => said("policies", reviewed.do.find((step) => step.notify).notify, { row: { review_every_months: months } });
  assert.deepEqual([words(12), words(0)], ["Reviewed: moved to its next review.", "Reviewed. Set Review every to plan its next review."]);
});

test("Home maintenance's Done today isn't offered again on a job done today, so a second press can't lose its Undo", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const done = partOf("home_maintenance", "job", (part) => part.type === "record").actions.find((action) => action.label === "Done today");
  const offered = (lastDone) => said("home_maintenance", done.showIf ?? "=true", { row: { last_done: lastDone } });
  assert.deepEqual([offered("2026-06-08"), offered("2026-06-01"), offered("")], [false, true, true]);
});

test("Event sign-ups doesn't offer Mark as going on a sign-up with no status, which it shows as Going", () => {
  const signup = partOf("event_signups", "signup", (part) => part.type === "record");
  const statuses = ["", "Going", "Waiting list", "Cancelled"];
  const each = (formula) => Object.fromEntries(statuses.map((status) => [status, said("event_signups", formula, { row: { status } })]));
  assert.deepEqual(each(signup.chips[0].value), { "": "Going", Going: "Going", "Waiting list": "Waiting list", Cancelled: "Cancelled" });
  const offered = (label) => each(signup.actions.find((action) => action.label === label).showIf);
  assert.deepEqual(offered("Mark as going"), { "": false, Going: false, "Waiting list": true, Cancelled: true });
  assert.deepEqual(offered("Move to the waiting list"), { "": true, Going: true, "Waiting list": false, Cancelled: true });
});

test("Workouts shows minutes a km to one decimal place, never a long fraction", () => {
  const pace = partOf("workouts", "workout", (part) => part.type === "record").fields.find((field) => field.label === "Minutes a km");
  const shown = (minutes) => said("workouts", pace.value, { row: { pace: minutes } });
  assert.deepEqual([shown(17 / 3), shown(6), shown(0)], ["5.7", "6", ""]);
});

test("Pocket money's goal bar names the goal even when what it's for is empty", () => {
  const bar = partOf("pocket_money", "kid", (part) => part.type === "progress");
  const label = (savingFor) => said("pocket_money", bar.label, { data: { item: { saving_for: savingFor } } });
  assert.deepEqual([label("A bike"), label("")], ["Towards A bike", "Towards their goal"]);
});

test("Study's course in trouble says what failed and to press Plan again, once", () => {
  const notice = partOf("study", "course", (part) => part.type === "record").notices.find((entry) => entry.title === "Something went wrong");
  const text = (note) => said("study", notice.text, { row: { note } });
  assert.deepEqual(
    [text("I couldn't plan this course: AI isn't switched on for this app."), text("The plan came back in a shape I can't use. Press Plan again."), text("")],
    [
      "I couldn't plan this course: AI isn't switched on for this app. Press Plan again, under Change the course, to try again.",
      "The plan came back in a shape I can't use. Press Plan again.",
      "Press Plan again, under Change the course, to try again."
    ]
  );
});

test("Shopping's Shop run before any shop says where to add them", () => {
  const first = partOf("shopping_list", "run", (part) => part.type === "text" && part.showIf === "=size(data.shops) == 0");
  assert.equal(first?.value, "No shops yet: add the shops you go to in Settings, under Shops.");
  assert.deepEqual([said("shopping_list", first.showIf, { data: { shops: [] } }), said("shopping_list", first.showIf, { data: { shops: [{ id: "1" }] } })], [true, false]);
});

test("a public page's button that sends what a visitor typed waits until the form is filled in as it must be", () => {
  // A visitor pressing Send on a form with a required field empty would otherwise be refused by the server after the press.
  const sending = TEMPLATES.flatMap((template) => Object.entries(template.definition.screens || {})
    .filter(([, screen]) => screen.public)
    .flatMap(([key, screen]) => partsIn(screen.content).filter((part) => part.type === "form")
      .flatMap((form) => (form.buttons || []).filter((button) => (button.do || []).some((step) => step.create?.values === "=form.values"))
        .map((button) => [`${template.key}/${key}/${button.label}`, button.disabled]))));
  assert.deepEqual(sending, [
    ["appointments/book/Request appointment", "=!form.valid"],
    ["contact_form/contact/Send", "=!form.valid"],
    ["feedback/give/Send", "=!form.valid"],
    ["event_signups/join/Sign me up", "=!form.valid"],
    ["visitor_log/sign_in/Sign in", "=!form.valid"]
  ]);
});
