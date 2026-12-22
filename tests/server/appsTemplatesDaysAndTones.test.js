import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What To-dos, Trip planner, Training records, Jobs and work orders, Timesheets, Films and shows and Workouts say of a
// record, each formula worked out as it runs, on Monday 8 June 2026: the words, tone and heading of a day, a status or a
// number, every case each formula has.
const { TEMPLATES } = __testables;
const definitionOf = (key) => TEMPLATES.find((template) => template.key === key).definition;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(definitionOf(key).screens[screen].content).find(found);
const recordOf = (key, screen) => partOf(key, screen, (part) => part.type === "record");
const listOf = (key, screen, from) => partOf(key, screen, (part) => part.type === "records" && part.from === from);
const said = (key, formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, withNamedFormulas(definitionOf(key).formulas, null));
/** What `formula` says of each row. */
const each = (key, formula, rows) => rows.map((row) => said(key, formula, { row }));

function onTheEighth(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

// ---- To-dos: a due time's group, words and tone ----

// No date, a day late, today, tomorrow, the last day of the week ahead, and ten days on.
const DUE = ["", "2026-06-07T09:00:00.000Z", "2026-06-08T09:00:00.000Z", "2026-06-09T09:00:00.000Z", "2026-06-15T09:00:00.000Z", "2026-06-18T09:00:00.000Z"];

// Its headings are the platform's date bands (D-334): the week ahead is the next 6 days.
test("To-dos heads each to-do by No due date, Overdue, Today, This week or Later", (context) => {
  onTheEighth(context);
  const list = listOf("todos", "todos", "todos");
  assert.deepEqual(each("todos", list.groupBy, DUE.map((due) => ({ due }))), ["No due date", "Overdue", "Today", "This week", "Later", "Later"]);
});

// Its words are the platform's dateWords (D-334): "Yesterday" for a day late.
test("To-dos says when each to-do is due, in its words", (context) => {
  onTheEighth(context);
  const list = listOf("todos", "todos", "todos");
  assert.deepEqual(each("todos", list.chip.value, DUE.map((due) => ({ due }))), ["No date", "Yesterday", "Today", "Tomorrow", "In 7 days", "In 10 days"]);
});

test("To-dos colours each due time by how near it is", (context) => {
  onTheEighth(context);
  const list = listOf("todos", "todos", "todos");
  assert.deepEqual(each("todos", list.chip.tone, DUE.map((due) => ({ due }))), ["neutral", "danger", "warning", "warning", "primary", "neutral"]);
});

// ---- Trip planner: how soon a trip is, and when it's over budget ----

test("Trip planner counts down to a trip: in so many days, tomorrow, on now, then back home", (context) => {
  onTheEighth(context);
  const list = listOf("trips", "trips", "trips");
  const trips = [["2026-06-18", "2026-06-21"], ["2026-06-10", "2026-06-12"], ["2026-06-09", "2026-06-12"], ["2026-06-08", "2026-06-08"], ["2026-06-01", "2026-06-08"], ["2026-06-01", "2026-06-07"]];
  assert.deepEqual(each("trips", list.chip.value, trips.map(([starts, ends]) => ({ starts, ends }))), ["In 10 days", "In 2 days", "Tomorrow", "On now", "On now", "Back home"]);
});

test("Trip planner warns, in danger's tone, only when a trip's plan costs more than its budget", (context) => {
  onTheEighth(context);
  const [notice] = recordOf("trips", "trip").notices;
  const rows = [{ budget: 50000, booked: 60000 }, { budget: 50000, booked: 50000 }, { budget: 0, booked: 60000 }];
  assert.deepEqual(each("trips", notice.showIf, rows), [true, false, false]);
  assert.deepEqual([notice.tone, notice.title], ["danger", "Over budget"]);
  assert.equal(said("trips", notice.text, { row: rows[0] }), "600.00 planned against a budget of 500.00.");
});

// ---- Training records: a certificate's words and tone ----

// Expired a week ago, expiring today, in 60 days, in 61 days, with no expiry, and renewed though it expired.
const CERTS = [
  { expires_on: "2026-06-01", renewed: false },
  { expires_on: "2026-06-08", renewed: false },
  { expires_on: "2026-08-07", renewed: false },
  { expires_on: "2026-08-08", renewed: false },
  { expires_on: "", renewed: false },
  { expires_on: "2026-06-01", renewed: true }
];

test("Training records says when a certificate expired or runs until, that it doesn't expire, or that it was renewed", (context) => {
  onTheEighth(context);
  const list = listOf("training", "records", "training_records");
  assert.deepEqual(each("training", list.chip.value, CERTS), ["Expired 1 Jun 2026", "Until 8 Jun 2026", "Until 7 Aug 2026", "Until 8 Aug 2026", "Doesn't expire", "Renewed"]);
});

test("Training records colours an expired certificate danger, one expiring within 60 days warning, and a renewed one neutral", (context) => {
  onTheEighth(context);
  const list = listOf("training", "records", "training_records");
  assert.deepEqual(each("training", list.chip.tone, CERTS), ["danger", "warning", "warning", "success", "neutral", "neutral"]);
});

test("A training record's page leads with danger only for a certificate that expired and wasn't renewed", (context) => {
  onTheEighth(context);
  assert.deepEqual(each("training", recordOf("training", "record").focus.tone, CERTS), ["danger", "primary", "primary", "primary", "primary", "primary"]);
});

// ---- Jobs and work orders: the heading a job sits under ----

// The date bands (D-334): a job on today, its days begun and not over, is under Today, one past its finish Overdue.
test("Jobs and work orders heads each open job by Overdue, Today, This week or Later", (context) => {
  onTheEighth(context);
  const list = listOf("work_orders", "jobs", "work_orders");
  const jobs = [["2026-06-06", "2026-06-10"], ["2026-06-08", "2026-06-08"], ["2026-06-03", "2026-06-07"], ["2026-06-09", "2026-06-09"], ["2026-06-15", "2026-06-16"], ["2026-06-16", "2026-06-17"]];
  assert.deepEqual(each("work_orders", list.groupBy, jobs.map(([starts, finishes]) => ({ starts, finishes }))), ["Today", "Today", "Overdue", "This week", "Later", "Later"]);
});

// ---- Timesheets: hours in words, and whether an entry is billable ----

test("Timesheets says an hour in the singular and other hours in the plural", () => {
  const list = listOf("timesheets", "entries", "time_entries");
  assert.deepEqual(each("timesheets", list.chip.value, [{ hours: 1 }, { hours: 2 }, { hours: 1.5 }, { hours: 0.5 }]), ["1 hour", "2 hours", "1.5 hours", "0.5 hours"]);
});

test("A time entry's page says whether it's billable, in its tone", () => {
  const [chip] = recordOf("timesheets", "entry").chips;
  const rows = [{ billable: true }, { billable: false }];
  assert.deepEqual(each("timesheets", chip.value, rows), ["Billable", "Not billable"]);
  assert.deepEqual(each("timesheets", chip.tone, rows), ["success", "neutral"]);
});

// ---- Films and shows: a status and a rating ----

// All's chip is the title's status in its choice's look (D-334); its rating is on its page.
test("Films and shows' All gives each title's status", () => {
  const all = partsIn(definitionOf("watchlist").screens.board.content).filter((part) => part.type === "records" && !part.where).at(0);
  assert.deepEqual(all.chip, { value: "=row.status" });
});

test("A title's page says how it was rated, or that it's on the list", () => {
  const { focus } = recordOf("watchlist", "title");
  assert.deepEqual(each("watchlist", focus.label, [{ rating: 4 }, { rating: 0 }]), ["Rated 4 of 5", "On the list"]);
});

// ---- Workouts: the calendar ----

test("Workouts' calendar names each workout by its kind and whole minutes", () => {
  const calendar = partOf("workouts", "calendar", (part) => part.type === "records");
  assert.deepEqual(each("workouts", calendar.title, [{ kind: "Run", minutes: 30 }, { kind: "Swim", minutes: 42.5 }]), ["Run · 30 min", "Swim · 42 min"]);
});
