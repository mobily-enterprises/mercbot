import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";

// What the ready-made apps show of a record's state, each part's formula worked out as it runs: a status's words and
// tone in every state the app has (an empty one too), a heading for each day, the words a button leaves behind. Each
// part is found by where it sits on its screen, so the words and tones hold however the app's formulas are written.
const { TEMPLATES } = __testables;
const definitionOf = (key) => TEMPLATES.find((template) => template.key === key).definition;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partOf = (key, screen, found) => partsIn(definitionOf(key).screens[screen].content).find(found);
const recordOf = (key, screen) => partOf(key, screen, (part) => part.type === "record");
const said = (key, formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, "map"])), formula, scope, withNamedFormulas(definitionOf(key).formulas, null));
/** Each status with what a formula of the row says of it. */
const each = (key, formula, statuses, row = (status) => ({ status })) => Object.fromEntries(statuses.map((status) => [status, said(key, formula, { row: row(status) })]));

test("Publishing desk shows each post's status in its tone", () => {
  const chip = recordOf("content_calendar", "post").chips[0];
  const queued = partOf("content_calendar", "queue", (part) => part.type === "records" && part.from === "publishing_posts");
  const statuses = ["", "Draft", "Queued", "Typed in", "Posted", "Failed"];
  const tones = { "": "neutral", Draft: "neutral", Queued: "primary", "Typed in": "primary", Posted: "success", Failed: "danger" };
  assert.deepEqual(each("content_calendar", chip.tone, statuses), tones);
  assert.deepEqual(each("content_calendar", queued.chip.tone, statuses), tones);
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

test("Quotes and invoices call a blank status Draft, in its chip, colour and buttons", () => {
  const invoiceStatuses = ["", "Draft", "Sent", "Paid", "Cancelled"];
  const all = partOf("invoices", "invoices", (part) => part.type === "records" && part.from === "invoices" && part.search);
  assert.deepEqual(each("invoices", all.chip.value, invoiceStatuses), { "": "Draft", Draft: "Draft", Sent: "Sent", Paid: "Paid", Cancelled: "Cancelled" });
  assert.deepEqual(each("invoices", all.chip.tone, invoiceStatuses), { "": "neutral", Draft: "neutral", Sent: "primary", Paid: "success", Cancelled: "danger" });
  assert.deepEqual(each("invoices", all.colour, invoiceStatuses), { "": "grey", Draft: "grey", Sent: "blue", Paid: "green", Cancelled: "red" });
  const invoice = recordOf("invoices", "invoice");
  const scope = (status) => ({ status, total: 1000, due: "", overdue: false });
  assert.deepEqual(each("invoices", invoice.chips[0].value, invoiceStatuses, scope), { "": "Draft", Draft: "Draft", Sent: "Sent", Paid: "Paid", Cancelled: "Cancelled" });
  assert.deepEqual(each("invoices", invoice.chips[0].tone, invoiceStatuses, scope), { "": "neutral", Draft: "neutral", Sent: "primary", Paid: "success", Cancelled: "danger" });
  assert.deepEqual(each("invoices", invoice.focus.label, invoiceStatuses, scope), { "": "Total", Draft: "Total", Sent: "Total", Paid: "Paid", Cancelled: "Total" });
  const offered = (record, label, statuses, row) => each("invoices", record.actions.find((action) => action.label === label).showIf, statuses, row);
  assert.deepEqual(offered(invoice, "Mark as sent", invoiceStatuses, scope), { "": true, Draft: true, Sent: false, Paid: false, Cancelled: false });
  assert.deepEqual(offered(invoice, "Cancel invoice", invoiceStatuses, scope), { "": true, Draft: true, Sent: true, Paid: false, Cancelled: false });

  const quoteStatuses = ["", "Draft", "Sent", "Accepted", "Declined", "Expired"];
  const quotes = partOf("invoices", "quotes", (part) => part.type === "records" && part.from === "quotes");
  assert.deepEqual(each("invoices", quotes.chip.value, quoteStatuses), { "": "Draft", Draft: "Draft", Sent: "Sent", Accepted: "Accepted", Declined: "Declined", Expired: "Expired" });
  assert.deepEqual(each("invoices", quotes.chip.tone, quoteStatuses), { "": "neutral", Draft: "neutral", Sent: "primary", Accepted: "success", Declined: "danger", Expired: "neutral" });
  assert.deepEqual(each("invoices", quotes.colour, quoteStatuses), { "": "grey", Draft: "grey", Sent: "blue", Accepted: "green", Declined: "red", Expired: "brown" });
  const quote = recordOf("invoices", "quote");
  const quoteScope = (status) => ({ status, total: 1000, invoice: "", valid_until: "" });
  assert.deepEqual(each("invoices", quote.chips[0].value, quoteStatuses, quoteScope), { "": "Draft", Draft: "Draft", Sent: "Sent", Accepted: "Accepted", Declined: "Declined", Expired: "Expired" });
  assert.deepEqual(each("invoices", quote.chips[0].tone, quoteStatuses, quoteScope), { "": "neutral", Draft: "neutral", Sent: "primary", Accepted: "success", Declined: "danger", Expired: "neutral" });
  assert.deepEqual(offered(quote, "Mark as sent", quoteStatuses, quoteScope), { "": true, Draft: true, Sent: false, Accepted: false, Declined: false, Expired: false });
});

test("Jobs and work orders call a blank status Booked, each status in its tone", () => {
  const statuses = ["", "Booked", "In progress", "Waiting for parts", "Done", "Invoiced"];
  const words = { "": "Booked", Booked: "Booked", "In progress": "In progress", "Waiting for parts": "Waiting for parts", Done: "Done", Invoiced: "Invoiced" };
  const tones = { "": "neutral", Booked: "neutral", "In progress": "primary", "Waiting for parts": "warning", Done: "success", Invoiced: "neutral" };
  const open = partOf("work_orders", "jobs", (part) => part.type === "records" && part.groupBy);
  const all = partOf("work_orders", "jobs", (part) => part.type === "records" && part.sort === "-starts");
  const job = recordOf("work_orders", "job").chips[0];
  for (const chip of [open.chip, all.chip, job]) {
    assert.deepEqual(each("work_orders", chip.value, statuses), words);
    assert.deepEqual(each("work_orders", chip.tone, statuses), tones);
  }
});

test("Trip planner, Gift ideas and Policies give each status its tone", () => {
  const trip = recordOf("trips", "trip").chips[0];
  assert.deepEqual(each("trips", trip.tone, ["", "Dreaming", "Planning", "Booked", "Done"]), { "": "neutral", Dreaming: "neutral", Planning: "primary", Booked: "success", Done: "neutral" });
  const trips = partOf("trips", "trips", (part) => part.type === "records" && part.from === "trips");
  assert.deepEqual(each("trips", trips.chip.tone, ["", "Dreaming", "Planning", "Booked", "Done"]), { "": "neutral", Dreaming: "neutral", Planning: "primary", Booked: "success", Done: "neutral" });
  const gift = recordOf("gift_ideas", "gift").chips[0];
  assert.deepEqual(each("gift_ideas", gift.tone, ["", "Idea", "Bought", "Wrapped", "Given"]), { "": "neutral", Idea: "neutral", Bought: "primary", Wrapped: "primary", Given: "success" });
  const policy = recordOf("policies", "policy").chips[0];
  assert.deepEqual(each("policies", policy.tone, ["", "Draft", "Approved", "Under review", "Retired"]), { "": "neutral", Draft: "neutral", Approved: "success", "Under review": "warning", Retired: "neutral" });
});

test("Contracts gives each status its tone", () => {
  const contract = recordOf("contracts", "contract").chips[0];
  assert.deepEqual(each("contracts", contract.tone, ["", "Draft", "Active", "Ending", "Ended"]), { "": "neutral", Draft: "neutral", Active: "success", Ending: "warning", Ended: "neutral" });
});

test("Gift ideas says what each button did to the gift", () => {
  const gift = recordOf("gift_ideas", "gift");
  const notified = (label) => said("gift_ideas", gift.actions.find((action) => action.label === label).do.find((step) => step.notify).notify, { row: { idea: "Scarf" } });
  assert.deepEqual(["Mark as bought", "Mark as wrapped", "Mark as given"].map(notified), ["Scarf is bought", "Scarf is wrapped", "Scarf is given"]);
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
