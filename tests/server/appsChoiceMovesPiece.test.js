import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { shownRowButtons } from "../../packages/apps/src/shared/listParts.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { moveButtons } from "../../packages/apps/src/shared/pieceMoves.js";
import { field } from "../support/appFields.mjs";

// A records piece over a choice field with moves (D-334): its `moves` setting offers each row the moves its value
// allows, as a list's ⋮ menu or cards' buttons (and a record page's top-bar actions), each shown on the rows it may move
// from (and to the roles the move is kept to) and setting the field, so the Builder writes no button pairs with showIf;
// buttons it writes by hand that only set such a field to fixed values are refused, pointing at the moves.
const STAGE = { "": ["New"], New: ["Doing"], Doing: ["Done", "New"], by: { Done: ["owner", "admin"] } };
const tables = [{
  id: "t_jobs",
  key: "jobs",
  label: "Jobs",
  obsolete: false,
  fields: [
    field("f_name", "name", "text", { required: true }),
    field("f_stage", "stage", "choice", { choices: ["New", "Doing", "Done"], moves: STAGE }),
    // A choice field stored before moves: no `moves` option at all.
    field("f_kind", "kind", "choice", { choices: ["Small", "Big"] })
  ]
}];
const app = (content, item) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "Jobs", icon: "check" }] },
  screens: {
    list: { data: { all: { from: "jobs" } }, content },
    item: item ?? { params: { id: { type: "string" } }, title: "=data.job.name", parent: "list", data: { job: { record: "jobs", id: "=params.id" } }, content: [{ type: "field", label: "Name", value: "=data.job.name" }] }
  }
});
const messages = (definition, options) => checkApp(definition, tables, options).map((error) => `${error.path}: ${error.message}`);
const piece = (extra = {}) => ({ type: "records", kind: "list", from: "jobs", name: "job", title: "=row.name", empty: "No jobs yet.", ...extra });
const recordPage = (extra = {}) => ({ params: { id: { type: "string" } }, parent: "list", content: [{ type: "record", from: "jobs", name: "job", fields: ["stage"], ...extra }] });
const set = (record, value) => [{ update: { record, set: { stage: value } } }];
/** The three moves of the stage, as a row offers them. */
const MOVES = [
  { label: "Move to New", icon: "flag", do: set("=row", "New"), showIf: '=row.stage in ["","Doing"]' },
  { label: "Move to Doing", icon: "flag", do: set("=row", "Doing"), showIf: '=row.stage in ["New"]' },
  { label: "Move to Done", icon: "flag", do: set("=row", "Done"), confirm: "Move this to Done? It can't be moved back.", showIf: '=row.stage in ["Doing"] && me.role in ["owner","admin"]' }
];

test("a list piece's moves are its rows' ⋮ menu, each shown on the rows it may move from and setting the field", () => {
  const definition = app([piece({ moves: "stage" })]);
  assert.deepEqual(messages(definition), []);
  const [list] = expandApp(definition, tables).screens.list.content;
  assert.deepEqual(list.trailing, { menu: MOVES });
});

test('"moves": true offers the moves of the table\'s first choice field that has them', () => {
  const [list] = expandApp(app([piece({ moves: true })]), tables).screens.list.content;
  assert.deepEqual(list.trailing, { menu: MOVES });
});

test("a cards piece's moves are each card's buttons, after its own", () => {
  const own = { label: "Call", icon: "phone", do: [{ notify: "Called." }] };
  const definition = app([piece({ kind: "cards", actions: [own], moves: "stage" })]);
  assert.deepEqual(messages(definition), []);
  const [cards] = expandApp(definition, tables).screens.list.content;
  assert.deepEqual(cards.actions, [own, ...MOVES]);
});

test("a record page's moves are top-bar actions over its record, before Edit", () => {
  const definition = app([piece({ open: "item" })], recordPage({ moves: "stage" }));
  assert.deepEqual(messages(definition), []);
  const bar = expandApp(definition, tables).screens.item.content.find((part) => part.type === "actions").content;
  assert.deepEqual(bar.map((button) => [button.label, button.do, button.showIf ?? null, button.confirm ?? null]), [
    ["Move to New", set("=data.jobs_record", "New"), '=data.jobs_record.stage in ["","Doing"]', null],
    ["Move to Doing", set("=data.jobs_record", "Doing"), '=data.jobs_record.stage in ["New"]', null],
    ["Move to Done", set("=data.jobs_record", "Done"), '=data.jobs_record.stage in ["Doing"] && me.role in ["owner","admin"]', "Move this to Done? It can't be moved back."],
    ["Edit", [{ openDialog: "edit_jobs_record" }], null, null]
  ]);
});

test("a record page's bar counts the most moves one record offers at once, never every move its field has", () => {
  // An order's status: five values a move reaches, but at most three offered from any one (New, Paid and Cancelled
  // to one saved with none, which reads as New).
  const STATUS = { New: ["Paid", "Cancelled"], Paid: ["Packed", "Cancelled"], Packed: ["Shipped", "Cancelled"], Shipped: ["Delivered"] };
  const orders = [{ ...tables[0], fields: [tables[0].fields[0], field("f_stage", "stage", "choice", { choices: ["New", "Paid", "Packed", "Shipped", "Delivered", "Cancelled"], default: "New", moves: STATUS })] }];
  const own = (count) => Array.from({ length: count }, (_, index) => ({ label: `Note ${index + 1}`, icon: "done", do: [{ notify: "Noted." }] }));
  const check = (actions) => checkApp(app([piece({ open: "item" })], recordPage({ moves: "stage", actions })), orders).map((error) => `${error.path}: ${error.message}`);
  assert.deepEqual(check(own(1)), []);
  assert.deepEqual(check(own(2)), [
    "screens.item.content[0].moves: offer up to 3 actions at once in the top bar, and the record's own actions are at most 4 with them: leave some actions out, or show the moves in a list's ⋮ menu."
  ]);
});

test("a move to a value with no moves out of it asks first, as it can't be moved back; the others don't", () => {
  // Hiring's stage: Hired and Rejected are where a candidate ends.
  const stage = field("f_stage", "stage", "choice", {
    choices: ["Applied", "Interview", "Offer", "Hired", "Rejected"],
    moves: { Applied: ["Interview", "Rejected"], Interview: ["Offer", "Rejected"], Offer: ["Hired", "Rejected"] }
  });
  assert.deepEqual(moveButtons(stage).map((button) => [button.label, button.confirm ?? null]), [
    // An empty stage may start anywhere, Applied too.
    ["Move to Applied", null],
    ["Move to Interview", null],
    ["Move to Offer", null],
    ["Move to Hired", "Move this to Hired? It can't be moved back."],
    ["Move to Rejected", "Move this to Rejected? It can't be moved back."]
  ]);
});

test("a record with no value is offered the moves the data gate allows it when its moves don't say where one starts", () => {
  const stage = field("f_stage", "stage", "choice", { choices: ["New", "Doing", "Done"], moves: { New: ["Doing"], Doing: ["Done"] } });
  assert.deepEqual(moveButtons(stage).map((button) => [button.label, button.showIf]), [
    ["Move to New", '=row.stage in [""]'],
    ["Move to Doing", '=row.stage in ["","New"]'],
    ["Move to Done", '=row.stage in ["","Doing"]']
  ]);
  // With a default, an empty field reads as it, so it's offered that and the moves from it.
  const started = field("f_stage", "stage", "choice", { choices: ["New", "Doing", "Done"], default: "New", moves: { New: ["Doing"], Doing: ["Done"] } });
  assert.deepEqual(moveButtons(started).map((button) => [button.label, button.showIf]), [
    ["Move to New", '=row.stage in [""]'],
    ["Move to Doing", '=row.stage in ["","New"]'],
    ["Move to Done", '=row.stage in ["Doing"]']
  ]);
});

test("a piece's moves are stored by the field's id, and true as it is", () => {
  assert.equal(toIds(app([piece({ moves: "stage" })]), tables).definition.screens.list.content[0].moves, "f_stage");
  assert.equal(toIds(app([piece({ moves: true })]), tables).definition.screens.list.content[0].moves, true);
  assert.equal(toIds(app([piece()], recordPage({ moves: "stage" })), tables).definition.screens.item.content[0].moves, "f_stage");
});

test("moves naming a choice field without them, as every field stored before them, are refused, naming those that have them", () => {
  assert.deepEqual(messages(app([piece({ moves: "kind" })])), [
    'screens.list.content[0].moves: is the choice field whose moves each record offers: kind has no moves (give it them with field_checks), and jobs has stage.'
  ]);
  const older = [{ ...tables[0], fields: tables[0].fields.filter((entry) => entry.key !== "stage") }];
  assert.deepEqual(checkApp(app([piece({ moves: true })]), older).map((error) => `${error.path}: ${error.message}`), [
    'screens.list.content[0].moves: is the choice field whose moves each record offers, and jobs has none: give a choice field its moves with field_checks first.'
  ]);
});

test("a kind with no row buttons doesn't take moves, and a list row's end holds them or a chip, never both", () => {
  assert.deepEqual(messages(app([piece({ kind: "board", column: "stage", moves: "stage" })])), [
    "screens.list.content[0].moves: the board kind doesn't take moves; list, cards do."
  ]);
  assert.deepEqual(messages(app([piece({ moves: "stage", chip: { value: "=row.stage" } })])), [
    "screens.list.content[0].moves: a row's end holds one thing, and its moves are its ⋮ menu: put the chip's words in the supporting line, or leave the moves out."
  ]);
});

test("the Builder's hand-written buttons that only set a field with moves to fixed values are refused, pointing at its moves", () => {
  const start = { label: "Start", icon: "done", do: set("=row", "Doing"), showIf: '=row.stage == "New"' };
  const finish = { label: "Finish", icon: "done", do: set("=row", "Done"), showIf: '=row.stage == "Doing"' };
  const list = { type: "list", rows: "=data.all", title: "=row.name", trailing: { menu: [start, finish] }, empty: "No jobs yet." };
  const words = 'sets stage to Doing and Done button by button, and stage has moves: let a records piece offer them, with "moves": "stage" (a list\'s ⋮ menu, cards\' buttons, a record page\'s top bar), never buttons with showIf.';
  assert.deepEqual(messages(app([list]), { before: null }), [`screens.list.content[0].trailing.menu: ${words}`]);
  // A screen the draft didn't change keeps its own (a template's).
  const kept = app([list]);
  assert.deepEqual(messages(kept, { before: structuredClone(kept) }), []);
  const page = app([piece({ open: "item" })], recordPage({ actions: [{ ...start, showIf: undefined }, { ...finish, showIf: undefined }] }));
  assert.deepEqual(messages(page, { before: null }), [`screens.item.content[0].actions: ${words}`]);
});

test("buttons setting a choice field without moves, or setting the field with more than its value, are left alone", () => {
  const big = { label: "Big", do: [{ update: { record: "=row", set: { kind: "Big" } } }] };
  const small = { label: "Small", do: [{ update: { record: "=row", set: { kind: "Small" } } }] };
  const list = (menu) => ({ type: "list", rows: "=data.all", title: "=row.name", trailing: { menu }, empty: "No jobs yet." });
  assert.deepEqual(messages(app([list([big, small])]), { before: null }), []);
  const renamed = { label: "Finish", do: [{ update: { record: "=row", set: { stage: "Done", name: "=row.name + \" (done)\"" } } }] };
  assert.deepEqual(messages(app([list([renamed, { label: "Start", do: set("=row", "Doing") }])]), { before: null }), []);
});

test("a row's buttons a showIf keeps are those it offers, as the tryout and a phone describe its first row", () => {
  const [list] = expandApp(app([piece({ moves: "stage" })]), tables).screens.list.content;
  const holds = (formula) => formula === MOVES[1].showIf;
  assert.deepEqual(shownRowButtons(list, holds), ["Move to Doing"]);
  // A part whose row buttons have no showIf offers them on every row, so the outline names none.
  assert.equal(shownRowButtons({ type: "list", trailing: { menu: [{ label: "Rename", do: [] }] } }, holds), null);
  assert.deepEqual(phoneView([{ list: "all", items: [{ title: "Fix the tap", offers: ["Move to Doing"] }], total: 1 }]).parts, [
    "list of 1: Fix the tap, the first's ⋮ menu: Move to Doing"
  ]);
  assert.deepEqual(phoneView([{ cards: "all", items: [{ title: "Fix the tap", offers: [] }], total: 1 }]).parts, [
    "cards of 1: Fix the tap, the first with no buttons"
  ]);
});
