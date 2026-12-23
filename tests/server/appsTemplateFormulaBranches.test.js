import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// The words and tones a ready-made app's own formulas give, each branch of them, on 8 June 2026: how Appointments groups
// and says a day (dateBand and dateWords, D-334) and the look of each status, what Budget's chip says and how it warns as a category nears its limit, when Car
// log's page warns of a date and how its chip's tone says how near it is, and when Contacts' page says a birthday is near.
// The template tests run only a few of these days; the rest are here, the formula itself evaluated as the screens do.
const definitionOf = (key) => __testables.TEMPLATES.find((template) => template.key === key).definition;

/** A template's named formula `name` called with `args`, a text as a text and a number as a double, on the test's day. */
const call = (key, name, ...args) => {
  const literal = (arg) => (typeof arg === "number" ? arg.toFixed(1) : JSON.stringify(arg));
  return evaluateFormula({}, `=${name}(${args.map(literal).join(", ")})`, {}, withNamedFormulas(definitionOf(key).formulas, null));
};

/** The texts of the notices `screen`'s record page shows for `row` (its showIf holding), as the page works them out. */
const notices = (key, screen, row, data = {}) => {
  const definition = definitionOf(key);
  const functions = withNamedFormulas(definition.formulas, null);
  const record = definition.screens[screen].content.find((part) => part.type === "record");
  const types = { row: "map", data: "map" };
  const scope = { row, data };
  return record.notices
    .filter((notice) => !notice.showIf || evaluateFormula(types, notice.showIf, scope, functions) === true)
    .map((notice) => evaluateFormula(types, notice.text, scope, functions));
};

function onTheDay(context) {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
}

/** What a formula of a screen's part gives for `row`, on the test's day, as the screens work it out. */
const said = (key, formula, row) => evaluateFormula({ row: "map" }, formula, { row }, withNamedFormulas(definitionOf(key).formulas, null));

test("Appointments' Upcoming groups an appointment by its band: Today, This week up to six days on, and Later after", (context) => {
  onTheDay(context);
  const { groupBy } = definitionOf("appointments").screens.upcoming.content[0];
  assert.deepEqual(
    ["2026-06-08T10:00:00.000Z", "2026-06-09T10:00:00.000Z", "2026-06-14T10:00:00.000Z", "2026-06-15T10:00:00.000Z"].map((starts) => said("appointments", groupBy, { starts })),
    ["Today", "This week", "This week", "Later"]
  );
});

test("Appointments says an appointment's day as Today, Tomorrow, in so many days, or the date of one gone by", (context) => {
  onTheDay(context);
  const { value } = definitionOf("appointments").screens.appointment.content[0].focus;
  assert.deepEqual(
    ["2026-06-08T10:00:00.000Z", "2026-06-09T10:00:00.000Z", "2026-06-11T10:00:00.000Z", "2026-06-05T10:00:00.000Z"].map((starts) => said("appointments", value, { starts })),
    ["Today", "Tomorrow", "In 3 days", "5 Jun 2026"]
  );
});

test("Appointments gives each status its look: a request amber, confirmed green, done grey, cancelled and no show red", () => {
  const status = __testables.TEMPLATES.find((template) => template.key === "appointments").tables.find((table) => table.key === "appointments").fields.find((field) => field.key === "status");
  assert.deepEqual(status.choices, [
    { value: "Requested", tone: "warning", colour: "amber" },
    { value: "Confirmed", tone: "success", colour: "green" },
    { value: "Done", tone: "neutral", colour: "grey" },
    { value: "Cancelled", tone: "danger", colour: "red" },
    { value: "No show", tone: "danger", colour: "red" }
  ]);
});

test("Budget's chip says what's left of a limit, how much it's over, or what was spent where there's no limit", () => {
  const words = (limit, spent) => call("budget", "left_words", limit, spent);
  assert.deepEqual([words(40000, 6420), words(40000, 45000), words(40000, 40000), words(0, 1250)], ["335.80 left", "50.00 over", "0.00 left", "12.50 spent"]);
});

test("Budget's chip is green up to 80% of the limit, amber past it, red over it, and neutral with no limit", () => {
  const tone = (limit, spent) => call("budget", "left_tone", limit, spent);
  assert.deepEqual(
    [tone(40000, 30000), tone(40000, 32000), tone(40000, 32001), tone(40000, 40000), tone(40000, 40001), tone(0, 500)],
    ["success", "success", "warning", "warning", "danger", "neutral"]
  );
});

test("Car log's page warns of a date 30 days off, and not of one 31 days off", (context) => {
  onTheDay(context);
  assert.deepEqual(notices("car_log", "vehicle", { service_due: "2026-07-09", insurance_renews: "", tax_due: "2026-07-08" }), ["Tax on 8 Jul."]);
  assert.deepEqual(notices("car_log", "vehicle", { service_due: "", insurance_renews: "2026-07-09", tax_due: "" }), []);
});

test("Car log's chip is red for a date gone by, amber today and tomorrow, blue within a week, and neutral further off or with no date", (context) => {
  onTheDay(context);
  const tone = (date) => call("car_log", "due_tone", date);
  assert.deepEqual(
    ["2026-06-07", "2026-06-08", "2026-06-09", "2026-06-10", "2026-06-15", "2026-06-16", ""].map(tone),
    ["danger", "warning", "warning", "primary", "primary", "neutral", "neutral"]
  );
});

test("Contacts' page says a birthday is today on the day", (context) => {
  onTheDay(context);
  assert.deepEqual(notices("contacts", "person", { birthday: "1990-06-08" }, { book: [] }), ["Birthday today"]);
});

test("Contacts' page says a birthday 14 days off, and nothing of one 15 days off", (context) => {
  onTheDay(context);
  assert.deepEqual(notices("contacts", "person", { birthday: "1990-06-22" }, { book: [] }), ["Birthday in 14 days"]);
  assert.deepEqual(notices("contacts", "person", { birthday: "1990-06-23" }, { book: [] }), []);
});

// Members' Renew is offered only while a renewal is due, so a second press (a double tap, or a second person) never
// moves a date on twice: an Active member with no date or renewing within the month, or a Lapsed one. Each is a Yearly
// member, as the page's row always names a plan (a Life member's is appsMembershipsRenew's).
test("Members offers Renew only while a renewal is due", (context) => {
  onTheDay(context);
  const record = definitionOf("memberships").screens.member.content.find((part) => part.type === "record");
  const renew = record.actions.find((action) => action.label === "Renew");
  const offered = (row) => said("memberships", renew.showIf, { plan: "Yearly", ...row });
  assert.deepEqual([
    offered({ status: "Active", renews: "2026-06-12", renews_soon: true }),
    offered({ status: "Active", renews: "", renews_soon: false }),
    offered({ status: "Active", renews: "2027-06-12", renews_soon: false }),
    offered({ status: "Lapsed", renews: "2026-04-01", renews_soon: false }),
    offered({ status: "Cancelled", renews: "2026-06-12", renews_soon: true })
  ], [true, true, false, true, false]);
});
