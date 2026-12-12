import assert from "node:assert/strict";
import test from "node:test";
import { movedValues, shiftDays } from "../../packages/apps/src/shared/boards.js";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { field } from "../support/appFields.mjs";

// Boards, calendars and timelines (D-140): the save check names what each needs, a view only shows them, a public one
// that moves needs visitors to be able to change what it moves, names and ids translate, and a move's values.
const tables = [{
  id: "t_jobs",
  key: "jobs",
  label: "Jobs",
  obsolete: false,
  titleFieldId: "f_name",
  fields: [
    field("f_name", "name", "text"),
    field("f_stage", "stage", "choice", { choices: ["Open", "Done"] }),
    field("f_starts", "starts", "date"),
    field("f_ends", "ends", "date"),
    field("f_visit", "visit", "datetime"),
    field("f_crew", "crew", "text"),
    field("f_owner", "owner", "email")
  ]
}];
const parts = {
  board: { type: "board", rows: "=data.jobs", groupBy: "stage", title: "=row.name", subtitle: "=row.crew", onClick: [{ notify: "=row.name" }] },
  calendar: { type: "calendar", rows: "=data.jobs", date: "starts", end: "ends", title: "=row.name", span: "week" },
  timeline: { type: "timeline", rows: "=data.jobs", start: "starts", end: "ends", groupBy: "crew", title: "=row.name" }
};
const app = (part, extra = {}) => ({
  home: "plan",
  screens: { plan: { data: { jobs: { from: "jobs" }, byStage: { from: "jobs", groupBy: "stage" } }, content: [part], ...extra.screen } },
  ...extra.app
});
/** The jobs table with its field `key` removed. */
const withRemoved = (key) => ({ ...tables[0], fields: tables[0].fields.map((entry) => (entry.key === key ? { ...entry, obsolete: true } : entry)) });

test("each part with what it needs passes; what's wrong is named", () => {
  for (const part of Object.values(parts)) assert.deepEqual(checkApp(app(part), tables), [], part.type);
  const at = (key) => `screens.plan.content[0].${key}`;
  assert.deepEqual(checkApp(app({ ...parts.board, groupBy: "name" }), tables), [{ path: at("groupBy"), message: 'is a choice field of jobs, and "name" isn\'t one.' }]);
  assert.deepEqual(checkApp(app({ ...parts.calendar, date: "crew" }), tables), [
    { path: at("date"), message: 'is a date or date and time field of jobs, and "crew" isn\'t one.' },
    { path: at("end"), message: 'is a field of the same type as crew of jobs, and "ends" isn\'t one.' }
  ]);
  assert.deepEqual(checkApp(app({ ...parts.calendar, end: "visit" }), tables), [{ path: at("end"), message: 'is a field of the same type as starts of jobs, and "visit" isn\'t one.' }]);
  assert.deepEqual(checkApp(app({ ...parts.calendar, span: "year" }), tables), [{ path: at("span"), message: "is month or week." }]);
  assert.deepEqual(checkApp(app({ ...parts.timeline, end: undefined }), tables), [{ path: at("end"), message: "is a field of the same type as starts of jobs." }]);
  assert.deepEqual(checkApp(app({ ...parts.board, title: undefined }), tables), [{ path: at("title"), message: 'a card needs a title, a formula over its record such as "=row.name".' }]);
  assert.deepEqual(checkApp(app({ ...parts.board, title: "=row.nope" }), tables), [{ path: at("title"), message: "jobs has no field \"nope\". Did you mean \"name\"?" }]);
  assert.deepEqual(checkApp(app({ ...parts.board, rows: "=data.byStage" }), tables), [
    { path: at("rows"), message: 'a board shows a list query of a table\'s records ("from"), not a script\'s or a total\'s.' },
    { path: at("onClick[0].notify"), message: "Unknown variable: row" }
  ]);
  assert.deepEqual(checkApp(app({ ...parts.board, move: "yes" }), tables), [{ path: at("move"), message: "is true or false." }]);
  assert.deepEqual(checkApp(app({ ...parts.board, color: "red" }), tables), [{ path: at("color"), message: '"color" isn\'t a setting of board.' }]);
});

test("a view only shows them; a public board that moves needs visitors to change what it moves", () => {
  assert.deepEqual(checkApp(app(parts.board), tables, { readOnly: true }), [{ path: "screens.plan.content[0].onClick", message: '"onClick" isn\'t a setting of board.' }]);
  const { onClick: _click, ...shown } = parts.board;
  assert.deepEqual(checkApp(app(shown), tables, { readOnly: true }), []);
  const open = (rule, part = shown) => app(part, { screen: { public: true }, app: { public: { home: "plan", signIn: "required", tables: { jobs: { can: ["list", "update"], rows: "own", owner: "owner", read: ["name", "stage", "crew"], ...rule } } } } });
  assert.deepEqual(checkApp(open({}), tables), [
    { path: "screens.plan.content[0].groupBy", message: 'visitors can\'t write jobs.stage: add "stage" to public.tables.jobs.write.' }
  ], "moving needs stage in write");
  assert.deepEqual(checkApp(open({ write: ["stage"] }), tables), [], "visitors may change the stage");
  assert.deepEqual(checkApp(open({ can: ["list"] }, { ...shown, move: false }), tables), [], "a board that doesn't move only reads");
});

test("a part's fields and card words are stored by ids and come back by names", () => {
  const { definition, errors: problems } = toIds(app(parts.timeline), tables);
  assert.deepEqual(problems, []);
  const stored = definition.screens.plan.content[0];
  assert.deepEqual([stored.start, stored.end, stored.groupBy, stored.title], ["f_starts", "f_ends", "f_crew", "=row.f_name"]);
  const back = toNames(definition, tables).screens.plan.content[0];
  assert.deepEqual([back.start, back.end, back.groupBy, back.title], ["starts", "ends", "crew", "=row.name"]);
  const board = toIds(app(parts.board), tables).definition.screens.plan.content[0];
  assert.deepEqual(board.onClick, [{ notify: "=row.f_name" }], "a card's click sees its row");
});

test("a move's values: a board's choice, a calendar's and a timeline's days, kept within what a card can do", () => {
  const table = tables[0];
  const record = { id: "1", f_stage: "Open", f_starts: "2026-02-27", f_ends: "2026-03-02", f_visit: "2026-11-27T09:30:00.000Z" };
  assert.deepEqual(movedValues(parts.board, table, record, "Done"), { f_stage: "Done" });
  assert.deepEqual(movedValues(parts.board, table, record, ""), { f_stage: null }, "back to none");
  assert.throws(() => movedValues(parts.board, table, record, "Gone"), { message: '"Gone" isn\'t one of this board\'s columns.' });
  assert.deepEqual(movedValues(parts.timeline, table, record, 2), { f_starts: "2026-03-01", f_ends: "2026-03-04" }, "both by two days, past February");
  assert.deepEqual(movedValues({ ...parts.calendar, date: "visit", end: undefined }, table, record, -1), { f_visit: "2026-11-26T09:30:00.000Z" }, "the time kept");
  assert.deepEqual(movedValues(parts.calendar, table, { ...record, f_ends: null }, 1), { f_starts: "2026-02-28" }, "no end: only the date");
  assert.throws(() => movedValues(parts.calendar, table, record, 1.5), { message: "A card moves by a whole number of days, at most 3660 at a time." });
  assert.equal(shiftDays("2024-02-28", 1), "2024-02-29", "a leap day");
});

test("a board whose column field was removed refuses a move to any column, even its empty one, naming the table and who can fix it", () => {
  const table = withRemoved(parts.board.groupBy);
  const record = { id: "1", f_stage: "Open" };
  const message = "Jobs no longer has the field its columns are of, so its cards can't move: ask the Builder to give this board another.";
  assert.throws(() => movedValues(parts.board, table, record, ""), { message }, "the empty column");
  assert.throws(() => movedValues(parts.board, table, record, "Done"), { message }, "a named column");
});

test("a calendar or timeline whose date field was removed refuses a move with words, rather than moving nothing", () => {
  const table = withRemoved("starts");
  const record = { id: "1", f_starts: "2026-02-27", f_ends: "2026-03-02" };
  const words = (part) => `Jobs no longer has the date field its cards are placed by, so they can't move: ask the Builder to give this ${part} another.`;
  assert.throws(() => movedValues(parts.calendar, table, record, 1), { message: words("calendar") });
  assert.throws(() => movedValues(parts.timeline, table, record, 1), { message: words("timeline") });
});

test("a move of more days than a card can go says how far it can", () => {
  assert.throws(() => movedValues(parts.calendar, tables[0], { id: "1", f_starts: "2026-02-27" }, 4000), { message: "A card moves by a whole number of days, at most 3660 at a time." });
});
