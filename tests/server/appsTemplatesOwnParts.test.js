import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The ready-made apps on the platform's own parts (D-334): a status's or a kind's colour is its choice's look, never a
// formula naming each value; a date in words or a band is dateWords or dateBand;
// Study's lesson text is Markdown and its question a callout, with no CSS. Each app's records from before keep showing what they showed: an empty status, which a formula
// read as the first one, is filled with it by the app's upgrade.
const { TEMPLATES } = __testables;
const templateOf = (key) => TEMPLATES.find((template) => template.key === key);
const tableOf = (key, table) => templateOf(key).tables.find((entry) => entry.key === table);
const fieldOf = (key, table, field) => tableOf(key, table).fields.find((entry) => entry.key === field);
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(templateOf(key).definition.screens[screen].content).find(found);
const recordOf = (key, screen) => partOf(key, screen, (part) => part.type === "record");
const said = (key, formula, row) => evaluateFormula({ row: "map" }, formula, { row }, withNamedFormulas(templateOf(key).definition.formulas, null));
/** A choice field's looks, by its values: only those with one. */
const looksOf = (key, table, field) => Object.fromEntries(fieldOf(key, table, field).choices.filter((choice) => typeof choice === "object").map(({ value, ...look }) => [value, look]));
/** The upgrades' fills of an empty field with a value, as [table, field, value]. */
const fillsOf = (key) => (templateOf(key).upgrades || []).flatMap((upgrade) => upgrade.steps).filter((step) => step.fill && step.fill.value !== undefined)
  .map(({ fill }) => [fill.table, fill.field, fill.value]);

function onTheEighth(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

test("Staff records shows each status in its own look, and a person saved without one as Active", () => {
  assert.deepEqual(looksOf("staff", "staff", "status"), { Active: { tone: "success" }, "On leave": { tone: "warning" } });
  assert.deepEqual(recordOf("staff", "person").chips, [{ value: "=row.status" }]);
  assert.deepEqual(fillsOf("staff"), [["staff", "status", "Active"]]);
  assert.equal(templateOf("staff").definition.formulas, undefined);
});

test("Staff records' directory searches names, jobs and emails, and narrows by department", () => {
  const directory = partOf("staff", "directory", (part) => part.type === "records" && !part.where?.includes("=="));
  assert.deepEqual([directory.searchIn, directory.filter], [["name", "job_title", "email"], "department"]);
});

test("Bills and subscriptions colour kinds and how often by their choices, and say a date in its words and band", (context) => {
  onTheEighth(context);
  assert.deepEqual(looksOf("subscriptions", "subscriptions", "category"), {
    Streaming: { colour: "red" }, Music: { colour: "purple" }, Software: { colour: "indigo" }, News: { colour: "grey" },
    Fitness: { colour: "green" }, "Cloud storage": { colour: "blue" }, "Phone and internet": { colour: "teal" }, Other: { colour: "brown" }
  });
  assert.deepEqual(looksOf("subscriptions", "bills", "every"), { Week: { colour: "orange" }, Month: { colour: "blue" }, Quarter: { colour: "teal" }, Year: { colour: "purple" }, Once: { colour: "grey" } });
  const bills = partOf("subscriptions", "bills", (part) => part.from === "bills");
  assert.deepEqual([bills.groupBy, bills.chip.value], ["=dateBand(row.next_due)", "=dateWords(row.next_due)"]);
  const subscription = recordOf("subscriptions", "subscription");
  const renews = ["", "2026-06-01", "2026-06-08", "2026-06-09", "2026-06-12", "2026-07-20"].map((day) => said("subscriptions", subscription.chips[1].value, { renews: day }));
  assert.deepEqual(renews, ["", "Renewed", "Renews today", "Renews tomorrow", "Renews in 4 days", "Renews on 20 Jul"]);
  assert.deepEqual(Object.keys(templateOf("subscriptions").definition.formulas).filter((name) => /_colour$|_group$|_words$|_short$/u.test(name)), ["every_words", "renew_words"]);
});

test("Suppliers and orders shows each status in its look, an order saved without one as Draft, and when one arrives in words", (context) => {
  onTheEighth(context);
  assert.deepEqual(looksOf("supplier_orders", "supplier_orders", "status"), {
    Draft: { colour: "grey" }, Ordered: { tone: "primary", colour: "blue" }, "Part received": { tone: "warning", colour: "amber" },
    Received: { tone: "success", colour: "green" }, Cancelled: { tone: "danger", colour: "red" }
  });
  const orders = partOf("supplier_orders", "orders", (part) => part.from === "supplier_orders" && !part.where);
  assert.deepEqual([orders.colour, orders.chip], ["=row.status", { value: "=row.status" }]);
  assert.deepEqual(recordOf("supplier_orders", "order").chips, [{ value: "=row.status" }]);
  const arriving = partOf("supplier_orders", "orders", (part) => part.type === "records" && part.label === "Arriving soon");
  assert.equal(said("supplier_orders", arriving.chip.value, { expected: "2026-06-10" }), "In 2 days");
  assert.deepEqual(fillsOf("supplier_orders"), [["supplier_orders", "status", "Draft"]]);
});

test("Daily takings colours each till by its choice", () => {
  assert.deepEqual(looksOf("takings", "takings", "till"), { "Main till": { colour: "blue" }, "Second till": { colour: "teal" }, "Web shop": { colour: "purple" }, "Market stall": { colour: "orange" } });
  assert.equal(partOf("takings", "days", (part) => part.from === "takings").colour, "=row.till");
});

test("To-dos heads each to-do by its date's band and says its due date in words", (context) => {
  onTheEighth(context);
  const list = partOf("todos", "todos", (part) => part.from === "todos");
  assert.equal(list.groupBy, '=row.due == "" ? "No due date" : dateBand(row.due)');
  assert.equal(said("todos", list.chip.value, { due: "2026-06-12T09:00:00.000Z" }), "In 4 days");
  assert.equal(said("todos", list.chip.value, { due: "" }), "No date");
});

test("Training records colours each kind of course by its choice", () => {
  assert.deepEqual(looksOf("training", "courses", "kind"), { Mandatory: { colour: "red" }, Safety: { colour: "orange" }, Skills: { colour: "blue" }, Certification: { colour: "purple" }, Induction: { colour: "teal" } });
  assert.equal(partOf("training", "courses", (part) => part.from === "courses").colour, "=row.kind");
  assert.deepEqual(recordOf("training", "course").chips, [{ value: "=row.kind", showIf: '=row.kind != ""' }]);
});

test("Trip planner shows each status and kind in its look, and a trip saved without one as Dreaming", () => {
  assert.deepEqual(looksOf("trips", "trips", "status"), { Planning: { tone: "primary" }, Booked: { tone: "success" } });
  assert.deepEqual(looksOf("trips", "trip_items", "kind"), { Flight: { colour: "blue" }, Train: { colour: "indigo" }, Car: { colour: "orange" }, Stay: { colour: "purple" }, Activity: { colour: "green" }, Food: { colour: "amber" }, Other: { colour: "grey" } });
  assert.deepEqual(recordOf("trips", "trip").chips, [{ value: "=row.status" }]);
  assert.deepEqual(fillsOf("trips"), [["trips", "status", "Dreaming"]]);
});

test("Visitor sign-in shows each purpose and whether a visitor is here in its look", () => {
  assert.deepEqual(looksOf("visitor_log", "office_visits", "purpose"), { Meeting: { colour: "blue" }, Interview: { colour: "purple" }, Delivery: { colour: "orange" }, Contractor: { colour: "brown" }, Other: { colour: "grey" } });
  assert.deepEqual(looksOf("visitor_log", "office_visits", "status"), { Here: { tone: "success" } });
  assert.deepEqual(recordOf("visitor_log", "visit").chips.map((chip) => chip.value + (chip.tone ?? "")), ["=row.status", "=row.purpose"]);
});

test("Films and shows shows each status and kind in its look, and a title saved without a status as Want to watch", () => {
  assert.deepEqual(looksOf("watchlist", "watchlist", "status"), { Watching: { tone: "primary" }, Watched: { tone: "success" } });
  assert.deepEqual(looksOf("watchlist", "watchlist", "kind"), { Film: { colour: "red" }, Series: { colour: "blue" }, Documentary: { colour: "green" } });
  assert.equal(recordOf("watchlist", "title").focus.value, "=row.status");
  assert.deepEqual(fillsOf("watchlist"), [["watchlist", "status", "Want to watch"]]);
});

test("Jobs and work orders shows each status and crew in its look, and a job saved without one as Booked", () => {
  assert.deepEqual(looksOf("work_orders", "work_orders", "status"), { "In progress": { tone: "primary" }, "Waiting for parts": { tone: "warning" }, Done: { tone: "success" } });
  assert.deepEqual(looksOf("work_orders", "work_orders", "crew"), { "Crew A": { colour: "blue" }, "Crew B": { colour: "purple" }, "Crew C": { colour: "teal" } });
  assert.deepEqual(recordOf("work_orders", "job").chips[0], { value: "=row.status" });
  assert.deepEqual(fillsOf("work_orders"), [["work_orders", "status", "Booked"]]);
});

test("Workouts colours each kind and effort by its choice", () => {
  assert.deepEqual(looksOf("workouts", "workouts", "kind"), { Run: { colour: "orange" }, Walk: { colour: "green" }, Cycle: { colour: "blue" }, Swim: { colour: "teal" }, Gym: { colour: "indigo" }, Yoga: { colour: "purple" }, Sport: { colour: "red" }, Other: { colour: "grey" } });
  assert.deepEqual(looksOf("workouts", "workouts", "effort"), { Easy: { colour: "green" }, Steady: { colour: "blue" }, Hard: { colour: "orange" }, "All out": { colour: "red" } });
  assert.deepEqual(recordOf("workouts", "workout").chips.map((chip) => chip.value), ["=row.kind", "=row.effort"]);
  assert.equal(templateOf("workouts").definition.formulas.kind_colour, undefined);
});

test("Study's lesson text is Markdown and its question a callout, with no style of their own", () => {
  assert.equal(templateOf("study").definition.style, undefined);
  assert.equal(partOf("study", "lesson", (part) => part.value === "=data.lesson.text").format, "markdown");
  assert.deepEqual(partOf("study", "quiz", (part) => part.value === "=data.q.question"), { type: "callout", tone: "primary", value: "=data.q.question" });
});
