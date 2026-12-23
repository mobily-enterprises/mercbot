import assert from "node:assert/strict";
import test from "node:test";
import { evaluateFormula, useDaySource } from "../../packages/apps/src/shared/formulas.js";
import { withNamedFormulas } from "../../packages/apps/src/shared/namedFormulas.js";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { moveButtons } from "../../packages/apps/src/shared/pieceMoves.js";
import { choiceValue } from "../../packages/apps/src/shared/choiceLooks.js";

// The ready-made apps' open questions of the user experience pass (3 Dec 2026), each answered as the person's standing
// rule says (its recommended answer, D-234): a state a button can't reach, a record that vanished with no way back, a
// list hidden on phones, numbers that disagree, a word naming two things.
const { TEMPLATES } = __testables;
const templateOf = (key) => TEMPLATES.find((template) => template.key === key);
const definitionOf = (key) => templateOf(key).definition;
const partsIn = (nodes) => (nodes || []).flatMap((node) => [node, ...partsIn(node.content), ...(node.tabs || []).flatMap((tab) => partsIn(tab.content))]);
const partsOf = (key, screen) => partsIn(definitionOf(key).screens[screen].content);
const partOf = (key, screen, found) => partsOf(key, screen).find(found);
const recordOf = (key, screen) => partOf(key, screen, (part) => part.type === "record");
/** The moves a record's page offers (D-334): its choice field's, as the record piece makes them ("Move to Paid"). */
function movesOf(key, screen) {
  const record = recordOf(key, screen);
  const field = templateOf(key).tables.find((table) => table.key === record?.from)?.fields.find((entry) => entry.key === record?.moves);
  return field ? moveButtons({ key: field.key, options: { moves: field.moves, default: field.default, choices: field.choices.map(choiceValue) } }) : [];
}
const buttonsOf = (key, screen) => [...(recordOf(key, screen)?.actions || []), ...movesOf(key, screen), ...partsOf(key, screen).filter((part) => part.type === "button")];
const buttonOf = (key, screen, label) => buttonsOf(key, screen).find((button) => button.label === label);
// A formula as a screen works it out: `row` and `data` as maps, a list's `where` over the record's own fields.
const said = (key, formula, scope) => evaluateFormula(Object.fromEntries(Object.keys(scope).map((name) => [name, Array.isArray(scope[name]) ? "list" : typeof scope[name] === "object" ? "map" : "dyn"])), formula, scope, withNamedFormulas(definitionOf(key).formulas, null));
const setBy = (button) => button.do.find((step) => step.update)?.update.set;
const onDay = (context, day) => {
  useDaySource(() => day);
  context.after(() => useDaySource(() => null));
};

test("Customer orders: a shipped order is marked as delivered from its page", () => {
  const delivered = buttonOf("orders", "order", "Move to Delivered");
  assert.ok(delivered, "the order page has Move to Delivered");
  const row = (status) => ({ status });
  const shows = (status) => said("orders", delivered.showIf, { row: row(status), data: { item: row(status) } });
  assert.deepEqual(["New", "Paid", "Packed", "Shipped", "Delivered"].map(shows), [false, false, false, true, false]);
  // What its press sets is the template's own test's ("A shipped order is marked as delivered").
  // In the bar with the order's other steps, its status's moves (D-334), not a button under the record (4 actions a page at
  // once, UX pass); Move to New for an order saved with no status.
  assert.deepEqual(movesOf("orders", "order").map((action) => action.label), ["Move to New", "Move to Paid", "Move to Packed", "Move to Shipped", "Move to Delivered", "Move to Cancelled"]);
  assert.equal(partsOf("orders", "order").filter((part) => part.type === "button").length, 0, "no button under the record");
});

test("Assets: a retired asset is listed under Retired, and Move to In use brings it back", () => {
  const retired = partOf("assets", "assets", (part) => part.type === "records" && part.label === "Retired");
  assert.ok(retired, "the Assets screen lists the retired ones");
  assert.deepEqual([said("assets", retired.where, { status: "Retired" }), said("assets", retired.where, { status: "In use" })], [true, false]);
  assert.equal(retired.open, "asset");
  const back = buttonOf("assets", "asset", "Move to In use");
  assert.equal(said("assets", back.showIf, { row: { status: "Retired" } }), true);
  const retire = buttonOf("assets", "asset", "Move to Retired");
  assert.deepEqual(["In use", "In storage", "Being repaired", "Retired"].map((status) => said("assets", retire.showIf, { row: { status } })), [true, true, true, false]);
});

test("Leave: an upcoming declined request is listed under Declined, and Approve takes it back", (context) => {
  onDay(context, "2026-06-08");
  const declined = partOf("leave", "requests", (part) => part.type === "records" && part.label === "Declined");
  assert.ok(declined, "the Requests screen lists the declined ones");
  const listed = (status, to) => said("leave", declined.where, { status, to });
  assert.deepEqual([listed("Declined", "2026-06-20"), listed("Declined", "2026-06-01"), listed("Approved", "2026-06-20")], [true, false, false]);
  const approve = buttonOf("leave", "request", "Move to Approved");
  assert.equal(said("leave", approve.showIf, { row: { status: "Declined" } }), true);
  assert.equal(said("leave", buttonOf("leave", "request", "Move to Declined").showIf, { row: { status: "Declined" } }), false);
});

test("Leave counts the working days a request takes, Monday to Friday", () => {
  const days = (from, to) => said("leave", "=days_words(row.from, row.to)", { row: { from, to } });
  // 8 Jun 2026 is a Monday.
  assert.deepEqual(
    [days("2026-06-08", "2026-06-08"), days("2026-06-08", "2026-06-12"), days("2026-06-08", "2026-06-14"), days("2026-06-12", "2026-06-15"), days("2026-06-13", "2026-06-14"), days("2026-06-08", "2026-06-19")],
    ["1 working day", "5 working days", "5 working days", "2 working days", "0 working days", "10 working days"]
  );
});

test("Job applications' closed ones show under the list on a phone", () => {
  const pane = partOf("job_applications", "applications", (part) => part.type === "supporting");
  assert.equal(pane.label, "Closed");
  assert.equal(pane.narrow, "below");
});

test("Contacts calls someone due a catch-up after 60 days, in its list, chip, focal value and brief", (context) => {
  onDay(context, "2026-06-08");
  const list = partOf("contacts", "people", (part) => part.type === "records" && part.label === "Catch up with");
  const person = recordOf("contacts", "person");
  const ago = (days) => new Date(Date.UTC(2026, 5, 8 - days)).toISOString().slice(0, 10);
  const listed = (days) => said("contacts", list.where, { last_contacted: ago(days) });
  const chip = (days) => said("contacts", person.chips[0].value, { row: { last_contacted: ago(days) } });
  const tone = (days) => said("contacts", person.focus.tone, { row: { last_contacted: ago(days) } });
  assert.deepEqual([listed(59), listed(60)], [false, true]);
  assert.deepEqual([chip(59), chip(60)], ["In touch", "Due a catch-up"]);
  assert.deepEqual([tone(59), tone(60)], ["primary", "danger"]);
  assert.equal(list.empty, "No one is due a catch-up: people not heard from for 60 days show here.");
  assert.match(definitionOf("contacts").brief, /60 days or more is due a catch-up/u);
});

test("Supplier orders adds a supplier on Suppliers, tagged as one so it's listed there", () => {
  const suppliers = partOf("supplier_orders", "suppliers", (part) => part.type === "records");
  assert.ok(suppliers, "Suppliers is a list that adds");
  assert.equal(suppliers.from, "organisations");
  assert.notEqual(suppliers.add, false);
  assert.deepEqual(suppliers.preset, { tags: ["supplier"] });
  assert.equal(said("supplier_orders", suppliers.where, { tags: ["supplier"] }), true);
  assert.equal(suppliers.open, "supplier");
  assert.equal(suppliers.empty, "No suppliers yet: add each one you order from.");
});

test("Contact form's message takes a whole message, not one line", () => {
  assert.equal(templateOf("contact_form").tables.find((table) => table.key === "enquiries").fields.find((field) => field.key === "message").type, "longtext");
});

test("Family health names the people it keeps family members, never Mercbot's people", () => {
  const { navigation } = definitionOf("family_health");
  assert.equal(navigation.items.find((item) => item.screen === "people").label, "Family");
  assert.equal(partOf("family_health", "people", (part) => part.type === "records" && part.from === "family_members").name, "family member");
  assert.equal(recordOf("family_health", "member").name, "family member");
});

test("Publishing desk with no channels says where posts go out and how to add them", () => {
  const { data } = definitionOf("content_calendar").screens.queue;
  const notice = partOf("content_calendar", "queue", (part) => part.type === "notice" && part.title === "No channels yet");
  assert.ok(notice, "the Queue says there are no channels");
  assert.equal(data.channels.from, "publishing_channels");
  assert.deepEqual([said("content_calendar", notice.showIf, { data: { channels: [] } }), said("content_calendar", notice.showIf, { data: { channels: [{ key: "1", count: 1 }] } })], [true, false]);
  assert.equal(notice.text, "Posts go out on channels: add your brand, then each channel it posts on, in Settings. Or ask Chorus to set the desk up.");
});

test("Hiring's button names the stage it sets, as the pipeline shows it", () => {
  const rejected = buttonOf("hiring", "candidate", "Move to Rejected");
  assert.ok(rejected, "Hiring moves a candidate to Rejected");
  assert.deepEqual(setBy(rejected), { stage: "Rejected" });
  assert.deepEqual(["Applied", "Interview", "Offer", "Hired", "Rejected"].map((stage) => said("hiring", rejected.showIf, { row: { stage } })), [true, true, true, false, false]);
  assert.ok(!JSON.stringify(definitionOf("hiring")).includes("urn"), "no Turn down or turned down left");
});

test("Meetings: an action is dropped from its edit, and a dropped one says so", () => {
  for (const screen of ["actions", "meetings"]) {
    const list = partOf("meetings", screen, (part) => part.type === "records" && part.from === "meeting_actions");
    assert.ok(list.fields.includes("status"), `${screen}'s action opens with its status`);
  }
  const onMeeting = partOf("meetings", "meeting", (part) => part.type === "records" && part.from === "meeting_actions");
  assert.equal(said("meetings", onMeeting.chip.value, { row: { status: "Dropped", due: "2026-06-01" } }), "Dropped");
});

test("Onboarding moves a starter into their first month", () => {
  const month = buttonOf("onboarding", "starter", "Move to First month");
  assert.ok(month, "a starter's page moves them into their first month");
  assert.deepEqual(["", "Preparing", "First week", "First month", "Done"].map((status) => said("onboarding", month.showIf, { row: { status } })), [false, false, true, false, false]);
  assert.deepEqual(setBy(month), { status: "First month" });
});

test("Trip planner says what a trip's plan costs, and keeps Booked for a booked trip", () => {
  const words = JSON.stringify([definitionOf("trips").screens, definitionOf("trips").suggestions]);
  assert.ok(!/booked of|booked against|have we booked/u.test(words), "no money said as booked");
  const progress = partOf("trips", "trip", (part) => part.type === "progress");
  assert.equal(said("trips", progress.label, { data: { item: { booked: 120000, budget: 150000 } } }), "1,200.00 planned of 1,500.00");
  assert.equal(templateOf("trips").tables.find((table) => table.key === "trips").fields.find((field) => field.key === "booked").label, "Planned");
});

test("Quotes and invoices titles each invoice by its number, so one to a private customer is never blank", () => {
  for (const [screen, label] of [["invoices", undefined], ["invoices", "Drafts"]]) {
    const list = partOf("invoices", screen, (part) => part.type === "records" && part.from === "invoices" && part.label === label);
    assert.deepEqual([list.title, list.overline], ["=row.number", "=row.customer"]);
  }
});

test("Learn to program's rewrite says which lessons it writes again", () => {
  const words = JSON.stringify(definitionOf("learn_to_program")) + JSON.stringify(templateOf("learn_to_program").scripts);
  assert.ok(!words.includes("Write them again"));
  assert.ok(buttonOf("learn_to_program", "course", "Write problem lessons again"), "the course page's button names the lessons");
});

// formatDate draws "d", "dd", "MM", "MMM", "MMMM", "yyyy", "EEE", "EEEE" and "HH:mm" (formulas.js); the ready-made apps
// keep to "d", "MMM", "yyyy" and "HH:mm", and any other letters are written out as they are, so Event sign-ups' public
// page once said "EEEE 15 DecM, 18:00" and its confirmation email "See you on 15 DecM." (UI pass, 3 Dec).
test("every date a ready-made app writes uses the parts formatDate draws", () => {
  const patterns = TEMPLATES.flatMap((template) => [...JSON.stringify(template.definition).matchAll(/formatDate\([^"]*?\\"([^\\]*)\\"\)/gu)].map(([, pattern]) => [template.key, pattern]));
  const calls = TEMPLATES.reduce((sum, template) => sum + [...JSON.stringify(template.definition).matchAll(/formatDate\(/gu)].length, 0);
  assert.equal(patterns.length, calls, "every formatDate of the templates is read, its pattern with it");
  assert.deepEqual(patterns.filter(([, pattern]) => /[A-Za-z]/u.test(pattern.replace(/\bd\b|MMM|yyyy|HH:mm|Today|Tomorrow/gu, ""))).map(([key, pattern]) => `${key}: ${pattern}`), []);
  const event = { starts: "2026-12-15T18:00:00.000Z" };
  assert.equal(said("event_signups", partOf("event_signups", "join", (part) => String(part.value).includes("formatDate")).value, { data: { event } }), "15 Dec, 18:00");
});

// A link field in a formula is the linked record's id, so Room bookings' calendar said "56 · 09:00" (UI pass, 3 Dec): it
// names a booking by its own title and time, as its list does.
test("Room bookings' calendar names each booking by its title and time, never the room's id", () => {
  const calendar = partOf("room_bookings", "week", (part) => part.kind === "calendar");
  const titled = (row) => said("room_bookings", calendar.title, { row });
  assert.equal(titled({ room: "56", title: "Team stand-up", starts: "2026-12-03T09:00:00.000Z" }), "Team stand-up · 09:00");
  assert.equal(titled({ room: "56", title: "", starts: "2026-12-03T09:00:00.000Z" }), "Booking · 09:00");
});

// A meeting's page lists its actions, done ones too: a done action said "1 day late" in red beside its tick (UI pass,
// 3 Dec), the heaviest mark on the page for something finished. A status colour and its words come from the same fact.
test("Meeting notes: a done action on its meeting's page says Done, never late", (context) => {
  onDay(context, "2026-06-08");
  const chip = partOf("meetings", "meeting", (part) => part.from === "meeting_actions").chip;
  const shown = (row) => [said("meetings", chip.value, { row }), said("meetings", chip.tone, { row })];
  assert.deepEqual(shown({ status: "Done", due: "2026-06-05" }), ["Done", "success"]);
  assert.deepEqual(shown({ status: "Open", due: "2026-06-05" }), ["3 days late", "danger"]);
  assert.deepEqual(shown({ status: "Dropped", due: "2026-06-05" }), ["Dropped", "neutral"]);
});
