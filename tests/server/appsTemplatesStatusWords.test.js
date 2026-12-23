import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { choiceLook, lookTone } from "../../packages/apps/src/shared/choiceLooks.js";
import { moveButtons } from "../../packages/apps/src/shared/pieceMoves.js";

// What the ready-made apps show of a record's state, each part's formula worked out as it runs: a status's words and
// tone in every state the app has (an empty one too), a heading for each day, the words a button leaves behind. Each
// part is found by where it sits on its screen, so the words and tones hold however the app's formulas are written.
const { TEMPLATES } = __testables;
const definitionOf = (key) => TEMPLATES.find((template) => template.key === key).definition;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(definitionOf(key).screens[screen].content).find(found);
const recordOf = (key, screen) => partOf(key, screen, (part) => part.type === "record");
const said = (key, formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, withNamedFormulas(definitionOf(key).formulas, null));
/** A template's field as its tables have it, its choices' looks beside their words (appCatalogue.js templateTables). */
const fieldOf = (key, table, field) => templateTables(TEMPLATES.find((template) => template.key === key)).find((entry) => entry.key === table).fields.find((entry) => entry.key === field);
/** Each value's chip tone from its choice's look, neutral without one, as a chip of "=row.<field>" draws it. */
const tonesOf = (key, table, field, values) => Object.fromEntries(values.map((value) => [value, lookTone(choiceLook(fieldOf(key, table, field), value)) ?? "neutral"]));
/** Each value's avatar colour from its choice's look. */
const colourOf = (key, table, field, values) => Object.fromEntries(values.map((value) => [value, choiceLook(fieldOf(key, table, field), value)?.colour]));
/** Each status with the moves a record page offers a row in it ("Move to …", D-334), as its buttons' showIf work it out. */
const movesOffered = (key, table, statuses, me = { role: "member" }, field = "status") => Object.fromEntries(statuses.map((status) => [
  status,
  moveButtons(fieldOf(key, table, field)).filter((button) => said(key, button.showIf, { row: { [field]: status }, me })).map((button) => button.label)
]));
/** Each status with what a formula of the row says of it. */
const each = (key, formula, statuses, row = (status) => ({ status })) => Object.fromEntries(statuses.map((status) => [status, said(key, formula, { row: row(status) })]));

test("Publishing desk shows each post's status in its tone", () => {
  const chip = recordOf("content_calendar", "post").chips[0];
  const queued = partOf("content_calendar", "queue", (part) => part.type === "records" && part.from === "publishing_posts");
  // The chips show the status itself, so they wear its look.
  assert.deepEqual([chip.value, chip.tone, queued.chip], ["=row.status", undefined, { value: "=row.status" }]);
  assert.deepEqual(tonesOf("content_calendar", "publishing_posts", "status", ["Draft", "Queued", "Typed in", "Posted", "Failed"]), { Draft: "neutral", Queued: "primary", "Typed in": "primary", Posted: "success", Failed: "danger" });
});

test("Publishing desk counts a post's characters against a limit of 3,000 or less, or one it's past half of", () => {
  const counted = recordOf("content_calendar", "post").chips[2];
  const line = partOf("content_calendar", "queue", (part) => part.type === "records" && part.from === "publishing_posts").supporting;
  const cases = [[0, 0], [100, 0], [100, 280], [300, 280], [100, 3000], [1000, 63206], [40000, 63206], [31603, 63206], [31604, 63206]];
  const row = ([characters, limit]) => ({ characters, limit, ideal_at: "" });
  assert.deepEqual(cases.map((entry) => said("content_calendar", counted.showIf, { row: row(entry) })), [false, false, true, true, true, false, true, false, true]);
  assert.deepEqual(cases.map((entry) => said("content_calendar", line, { row: row(entry) })), [
    "Any time", "Any time", "Any time · 100/280", "Any time · 300/280", "Any time · 100/3000", "Any time",
    "Any time · 40000/63206", "Any time", "Any time · 31604/63206"
  ]);
});

// A status's tone and avatar colour are its choice's look (D-334), and a record starts as a Draft (its default), so
// no formula names a tone or stands in for an empty status.
test("Quotes and invoices start as a Draft, and each status's chip and avatar wear its look", () => {
  const invoiceStatuses = ["Draft", "Sent", "Paid", "Cancelled"];
  const all = partOf("invoices", "invoices", (part) => part.type === "records" && part.from === "invoices" && part.search);
  assert.deepEqual([all.chip, all.colour], [{ value: "=row.status" }, "=row.status"]);
  assert.deepEqual(tonesOf("invoices", "invoices", "status", invoiceStatuses), { Draft: "neutral", Sent: "primary", Paid: "success", Cancelled: "danger" });
  assert.deepEqual(colourOf("invoices", "invoices", "status", invoiceStatuses), { Draft: "grey", Sent: "blue", Paid: "green", Cancelled: "red" });
  assert.equal(fieldOf("invoices", "invoices", "status").options.default, "Draft");
  const invoice = recordOf("invoices", "invoice");
  const scope = (status) => ({ status, total: 1000, due: "", overdue: false });
  assert.deepEqual(invoice.chips[0], { value: "=row.status" });
  assert.deepEqual(each("invoices", invoice.focus.label, invoiceStatuses, scope), { Draft: "Total", Sent: "Total", Paid: "Paid", Cancelled: "Total" });
  assert.equal(invoice.moves, "status");
  assert.deepEqual(movesOffered("invoices", "invoices", invoiceStatuses), {
    Draft: ["Move to Sent", "Move to Cancelled"], Sent: ["Move to Paid", "Move to Cancelled"], Paid: ["Move to Sent"], Cancelled: []
  });

  const quoteStatuses = ["Draft", "Sent", "Accepted", "Declined", "Expired"];
  const quotes = partOf("invoices", "quotes", (part) => part.type === "records" && part.from === "quotes");
  assert.deepEqual([quotes.chip, quotes.colour, recordOf("invoices", "quote").chips[0]], [{ value: "=row.status" }, "=row.status", { value: "=row.status" }]);
  assert.deepEqual(tonesOf("invoices", "quotes", "status", quoteStatuses), { Draft: "neutral", Sent: "primary", Accepted: "success", Declined: "danger", Expired: "neutral" });
  assert.deepEqual(colourOf("invoices", "quotes", "status", quoteStatuses), { Draft: "grey", Sent: "blue", Accepted: "green", Declined: "red", Expired: "brown" });
  assert.equal(fieldOf("invoices", "quotes", "status").options.default, "Draft");
  assert.equal(recordOf("invoices", "quote").moves, "status");
  assert.deepEqual(movesOffered("invoices", "quotes", quoteStatuses), {
    Draft: ["Move to Sent"], Sent: ["Move to Accepted", "Move to Declined", "Move to Expired"], Accepted: [], Declined: ["Move to Sent"], Expired: ["Move to Sent"]
  });
});

// A lead's and a deal's page moves its stage (D-334), each stage offering the moves out of it; Customer and Won are kept.
test("CRM's lead and deal pages offer their stage's moves", () => {
  assert.deepEqual([recordOf("crm", "lead").moves, recordOf("crm", "deal").moves], ["stage", "stage"]);
  assert.deepEqual(movesOffered("crm", "crm_contacts", ["Lead", "Qualified", "Customer", "Lost"], undefined, "stage"), {
    Lead: ["Move to Qualified", "Move to Lost"], Qualified: ["Move to Customer", "Move to Lost"], Customer: [], Lost: ["Move to Lead"]
  });
  assert.deepEqual(movesOffered("crm", "deals", ["New", "Proposal", "Won", "Lost"], undefined, "stage"), {
    New: ["Move to Proposal", "Move to Lost"], Proposal: ["Move to Won", "Move to Lost"], Won: [], Lost: ["Move to New"]
  });
});

test("Event sign-ups' sign-up page moves a sign-up between Going, the waiting list and Cancelled", () => {
  assert.equal(recordOf("event_signups", "signup").moves, "status");
  assert.deepEqual(movesOffered("event_signups", "signups", ["Going", "Waiting list", "Cancelled"]), {
    Going: ["Move to Waiting list", "Move to Cancelled"], "Waiting list": ["Move to Going", "Move to Cancelled"], Cancelled: ["Move to Going", "Move to Waiting list"]
  });
});

// Its chips show the status itself, each in its choice's look (D-334): a job saved without one is filled in as Booked by
// the template's upgrade, as its chips called it.
test("Jobs and work orders show each job's status in its chips, as its choice's look draws it", () => {
  const open = partOf("work_orders", "jobs", (part) => part.type === "records" && part.groupBy);
  const all = partOf("work_orders", "jobs", (part) => part.type === "records" && part.sort === "-starts");
  const job = recordOf("work_orders", "job").chips[0];
  assert.deepEqual([open.chip, all.chip, job], [{ value: "=row.status" }, { value: "=row.status" }, { value: "=row.status" }]);
});

test("Trip planner, Gift ideas and Policies show each status in its look", () => {
  // Their status chips are the status itself, in its choice's look (D-334).
  assert.deepEqual(recordOf("trips", "trip").chips, [{ value: "=row.status" }]);
  assert.deepEqual(recordOf("gift_ideas", "gift").chips[0], { value: "=row.status" });
  assert.deepEqual(tonesOf("gift_ideas", "gifts", "status", ["Idea", "Bought", "Wrapped", "Given"]), { Idea: "neutral", Bought: "primary", Wrapped: "primary", Given: "success" });
  assert.deepEqual(recordOf("policies", "policy").chips[0], { value: "=row.status", showIf: "=row.status != \"\"" });
  assert.deepEqual(tonesOf("policies", "policies", "status", ["Draft", "Approved", "Under review", "Retired"]), { Draft: "neutral", Approved: "success", "Under review": "warning", Retired: "neutral" });
});

test("Contracts gives each status its tone", () => {
  const contract = recordOf("contracts", "contract").chips[0];
  assert.deepEqual([contract.value, contract.tone], ["=row.status", undefined]);
  assert.deepEqual(tonesOf("contracts", "contracts", "status", ["Draft", "Active", "Ending", "Ended"]), { Draft: "neutral", Active: "success", Ending: "warning", Ended: "neutral" });
});

test("Gift ideas moves a gift on from an idea to given, and a step back", () => {
  assert.equal(recordOf("gift_ideas", "gift").moves, "status");
  assert.deepEqual(movesOffered("gift_ideas", "gifts", ["Idea", "Bought", "Wrapped", "Given"]), {
    Idea: ["Move to Bought"], Bought: ["Move to Idea", "Move to Wrapped", "Move to Given"], Wrapped: ["Move to Bought", "Move to Given"], Given: ["Move to Wrapped"]
  });
});

test("Staff rota heads each shift by Earlier, Today, Tomorrow or its day", (context) => {
  useDaySource(() => "2026-06-08");
  context.after(() => useDaySource(() => null));
  const { groupBy } = partOf("shifts", "today", (part) => part.type === "records");
  const heading = (starts) => said("shifts", groupBy, { row: { starts } });
  assert.deepEqual(
    ["2026-06-07T22:00:00.000Z", "2026-06-08T09:00:00.000Z", "2026-06-09T12:00:00.000Z", "2026-06-10T08:00:00.000Z", "2026-06-15T08:00:00.000Z", "2026-06-16T08:00:00.000Z", "2026-06-22T08:00:00.000Z"].map(heading),
    ["Earlier", "Today", "Tomorrow", "10 Jun", "15 Jun", "16 Jun", "22 Jun"]
  );
});

// A home's courses are everyone's (2026-12-12): Learn lists every course made in the home, so it says "Courses", never
// "Your courses", and the script it lists them with says they're the home's.
const courseList = (key) => {
  const list = partOf(key, "learn", (part) => part.type === "records" && part.rows?.script === "my_courses");
  const script = TEMPLATES.find((template) => template.key === key).scripts.find((entry) => entry.key === "my_courses");
  return [list.label, script.summary];
};

test("Study lists the home's courses under Courses, and my_courses says they're the home's", () => {
  assert.deepEqual(courseList("study"), ["Courses", "The home's courses that aren't archived, newest first, each with how many of its lessons the person has done and the stars they've won."]);
});

test("Learn to program lists the home's courses under Courses, and my_courses says they're the home's", () => {
  assert.deepEqual(courseList("learn_to_program"), ["Courses", "The home's courses, newest first, each with how many of its lessons the person has done."]);
});
