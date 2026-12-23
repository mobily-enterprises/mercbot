import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { ORDER_GAP, reorderChanges } from "../../packages/apps/src/shared/pieceOrder.js";
import { phoneView } from "../../packages/apps/src/server/phoneView.js";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { field } from "../support/appFields.mjs";

// A list or cards in their own order (D-334): a records piece's `"order": "<number field>"` sorts its records by that
// field, gives each row a drag handle and Move up and Move down in its ⋮ menu, and a move renumbers the shown records
// through one updateMany, keeping the numbers they hold when those already tell them apart, else with gaps.
const tables = [{
  id: "t_steps",
  key: "steps",
  label: "Steps",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    field("f_name", "name", "text", { required: true }),
    field("f_place", "place", "number"),
    field("f_cost", "cost", "money"),
    field("f_twice", "twice", "number", { formula: "=place * 2" })
  ]
}];
const app = (content, data = { all: { from: "steps" } }) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "Steps", icon: "check" }] },
  screens: { list: { data, content } }
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const piece = (extra = {}) => ({ type: "records", kind: "list", from: "steps", name: "step", title: "=row.name", empty: "No steps yet.", ...extra });
const listPart = (extra = {}) => ({ type: "list", rows: "=data.all", title: "=row.name", empty: "No steps yet.", ...extra });

test("a list piece in its own order sorts its records by the field, and its list part keeps the field", () => {
  const definition = app([piece({ order: "place" })]);
  assert.deepEqual(messages(definition), []);
  const screen = expandApp(definition, tables).screens.list;
  const list = screen.content.find((part) => part.type === "list");
  assert.deepEqual([screen.data.steps_shown.sort, list.order], ["place", "place"]);
});

test("a cards piece in its own order sorts its records by the field, and its cards part keeps the field", () => {
  const definition = app([piece({ kind: "cards", order: "place" })]);
  assert.deepEqual(messages(definition), []);
  const screen = expandApp(definition, tables).screens.list;
  const cards = screen.content.find((part) => part.type === "cards");
  assert.deepEqual([screen.data.steps_shown.sort, cards.order], ["place", "place"]);
});

test("a piece saved before order still sorts by its title and has no order", () => {
  const screen = expandApp(app([piece()]), tables).screens.list;
  const list = screen.content.find((part) => part.type === "list");
  assert.deepEqual([screen.data.steps_shown.sort, Object.hasOwn(list, "order")], ["name", false]);
});

test("a piece's order and a list part's are stored by the field's id and read back by its name", () => {
  const definition = app([piece({ order: "place" }), listPart({ order: "place" })], { all: { from: "steps", sort: "place" } });
  const stored = toIds(definition, tables).definition;
  assert.deepEqual(stored.screens.list.content.map((part) => part.order), ["f_place", "f_place"]);
  assert.deepEqual(toNames(stored, tables).screens.list.content.map((part) => part.order), ["place", "place"]);
});

test("an order that isn't a number field people set is refused, naming the table's", () => {
  assert.deepEqual(messages(app([piece({ order: "cost" }), piece({ order: "twice" }), piece({ order: 3 })])), [
    "screens.list.content[0].order: is the number field the records are kept in order by, which each move renumbers: steps has place.",
    "screens.list.content[1].order: is the number field the records are kept in order by, which each move renumbers: steps has place.",
    "screens.list.content[2].order: is the number field the records are kept in order by, which each move renumbers: steps has place."
  ]);
});

test("a piece in its own order takes no sort, headings or script's rows", () => {
  assert.deepEqual(messages(app([piece({ order: "place", sort: "name" }), piece({ order: "place", groupBy: "=row.name" })])), [
    "screens.list.content[0].sort: a list in its own order is sorted by place: leave sort out.",
    "screens.list.content[1].groupBy: a list in its own order is one run of records, moved among each other: leave groupBy out."
  ]);
  assert.deepEqual(messages(app([piece({ order: "place", rows: { script: "ranked" } })]))
    .filter((message) => message.includes(".order:")), [
    "screens.list.content[0].order: a script's rows can't be put in order: leave order out, or show the table's own records."
  ]);
  assert.deepEqual(messages(app([piece({ kind: "gallery", image: "=row.name", order: "place" })])), [
    "screens.list.content[0].order: the gallery kind doesn't take order; list, cards do."
  ]);
});

test("a list part in its own order needs its query sorted by the field", () => {
  assert.deepEqual(messages(app([listPart({ order: "place" })])), [
    'screens.list.content[0].order: a list in its own order shows its records by it: give its query "sort": "place".'
  ]);
  assert.deepEqual(messages(app([listPart({ order: "place" })], { all: { from: "steps", sort: "place" } })), []);
});

const rows = (...places) => places.map((place, index) => ({ id: String(index + 1), place }));

test("a move among numbers that tell the records apart swaps the numbers, changing only the records that moved", () => {
  assert.deepEqual(reorderChanges(rows(10, 20, 30, 40), "place", "1", { after: "3" }), [
    { id: "2", value: 10 },
    { id: "3", value: 20 },
    { id: "1", value: 30 }
  ]);
});

test("a move up puts the record before the one named", () => {
  assert.deepEqual(reorderChanges(rows(1, 2, 3), "place", "3", { before: "2" }), [
    { id: "3", value: 2 },
    { id: "2", value: 3 }
  ]);
});

test("records with no number or the same one are renumbered with gaps", () => {
  assert.deepEqual(reorderChanges(rows(null, null, 5), "place", "3", { before: "1" }), [
    { id: "3", value: ORDER_GAP },
    { id: "1", value: 2 * ORDER_GAP },
    { id: "2", value: 3 * ORDER_GAP }
  ]);
  assert.deepEqual(reorderChanges(rows(1, 1), "place", "1", { after: "2" }), [
    { id: "2", value: ORDER_GAP },
    { id: "1", value: 2 * ORDER_GAP }
  ]);
});

test("a move to where the record already is changes nothing", () => {
  assert.deepEqual(reorderChanges(rows(10, 20, 30), "place", "2", { after: "1" }), []);
});

test("a move of a record not shown, or beside one not shown, is refused in words", () => {
  assert.throws(() => reorderChanges(rows(10, 20), "place", "9", { after: "1" }), { message: "That record isn't in this list any more: it has been read again." });
  assert.throws(() => reorderChanges(rows(10, 20), "place", "1", { after: "9" }), { message: "That record isn't in this list any more: it has been read again." });
  assert.throws(() => reorderChanges(rows(10, 20), "place", "1", "up"), { message: "A record moves before or after another of the list." });
});

/**
 * The live app's one screen, expanded, on a gate holding `count` steps; each read and write it's asked is counted. The
 * app is loaded with `loadedTables`, the home's tables as they are now (a field retired since the screen was saved).
 */
function movedOn(count, content = [piece({ order: "place" })], { totalKnown = true, loadedTables = tables } = {}) {
  const definition = expandApp(app(content), tables);
  const records = Array.from({ length: count }, (_, index) => ({ id: String(index + 1), f_name: `Step ${index + 1}`, f_place: index + 1 }));
  const calls = [];
  const gate = {
    read: async (ctx, tableId, read) => {
      calls.push(["read", tableId, read.sort, read.page]);
      const size = read.page.size;
      return { records: records.slice(0, size), total: totalKnown ? records.length : null };
    },
    updateMany: async (ctx, tableId, changes) => {
      calls.push(["updateMany", tableId, changes]);
      return [];
    }
  };
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "steps", name: "Steps", kind: "app" }, version: { id: "v_1", draft: false }, definition, tables: loadedTables }) },
    gate,
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  const path = `content/${definition.screens.list.content.findIndex((part) => part.type === "list" || part.type === "cards")}`;
  const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
  const move = (row, to) => runtime.move(ctx, { slug: "steps", version: "live", screen: "list", path, row, to });
  return { move, calls };
}

test("a move reads the list once and renumbers its records in one updateMany", async () => {
  const { move, calls } = movedOn(3);
  assert.deepEqual(await move("3", { before: "1" }), { moved: true });
  assert.deepEqual(calls, [
    ["read", "t_steps", [{ field: "f_place", desc: false }], { size: 100, number: 1 }],
    ["updateMany", "t_steps", [{ id: "3", values: { f_place: 1 } }, { id: "1", values: { f_place: 2 } }, { id: "2", values: { f_place: 3 } }]]
  ]);
});

test("a move of cards renumbers them as a list's does", async () => {
  const { move, calls } = movedOn(2, [piece({ kind: "cards", order: "place" })]);
  await move("1", { after: "2" });
  assert.deepEqual(calls.at(-1), ["updateMany", "t_steps", [{ id: "2", values: { f_place: 1 } }, { id: "1", values: { f_place: 2 } }]]);
});

test("a move costs the same two calls at three records and at a hundred", async () => {
  const few = movedOn(3);
  await few.move("2", { after: "3" });
  const many = movedOn(100);
  await many.move("50", { after: "51" });
  assert.deepEqual([few.calls.map(([kind]) => kind), many.calls.map(([kind]) => kind)], [["read", "updateMany"], ["read", "updateMany"]]);
  assert.equal(many.calls[1][2].length, 2, "only the two records that swapped places are written");
});

test("a list holding more records than it shows at once can't be put in order, and says why", async () => {
  const { move, calls } = movedOn(101);
  await assert.rejects(move("2", { after: "3" }), {
    statusCode: 400,
    code: "apps_order_too_many",
    message: "This list holds more than 100 records, too many to put in order by moving them: ask the Builder to narrow it down."
  });
  assert.deepEqual(calls.map(([kind]) => kind), ["read"]);
});

// A read that doesn't say how many the list holds may have more past its first page: renumbering that page alone could
// give a record past it the same number, so the list isn't put in order.
test("a list whose size the read doesn't say can't be put in order, and says why", async () => {
  const { move, calls } = movedOn(100, undefined, { totalKnown: false });
  await assert.rejects(move("2", { after: "3" }), { statusCode: 400, code: "apps_order_too_many" });
  assert.deepEqual(calls.map(([kind]) => kind), ["read"]);
});

test("a list whose order field has been retired refuses a move, and reads and writes nothing", async () => {
  const retired = [{ ...tables[0], fields: tables[0].fields.map((entry) => (entry.key === "place" ? { ...entry, obsolete: true } : entry)) }];
  const { move, calls } = movedOn(3, undefined, { loadedTables: retired });
  await assert.rejects(move("3", { before: "1" }), {
    statusCode: 409,
    code: "apps_order_field_removed",
    message: "Steps no longer has the number field this list is kept in order by: ask the Builder to give it another."
  });
  assert.deepEqual(calls, []);
});

test("a move that changes nothing writes nothing", async () => {
  const { move, calls } = movedOn(3);
  assert.deepEqual(await move("2", { after: "1" }), { moved: true });
  assert.deepEqual(calls.map(([kind]) => kind), ["read"]);
});

test("a list saved before order still refuses a move, as it always did", async () => {
  const { move } = movedOn(3, [piece()]);
  await assert.rejects(move("1", { after: "2" }), { code: "apps_move_not_found" });
});

test("a phone's view says a list in its own order is dragged, or moved from its ⋮ menu", () => {
  assert.deepEqual(phoneView([{ list: "all", items: [{ title: "Mix" }], total: 1, order: "place" }]).parts, [
    "list of 1: Mix, in its own order by place: a drag handle on each row, and Move up and Move down in its ⋮ menu"
  ]);
  assert.deepEqual(phoneView([{ cards: "all", items: [{ title: "Mix" }], total: 1 }]).parts, ["cards of 1: Mix"]);
});
