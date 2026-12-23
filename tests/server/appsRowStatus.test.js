import assert from "node:assert/strict";
import test from "node:test";
import { checkApp, checkAppWithIds } from "../../packages/apps/src/shared/check.js";
import { expandPieces } from "../../packages/apps/src/shared/library.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A row's status at a glance (D-334): a list item's leading icon may be a formula of its row giving an icon's name, with
// a tone (one of a chip's, or a formula of the row), and a records piece's `icon` the same ("iconTone" its tone); cards,
// a gallery and a board's cards show a status chip, as a list's row does. A list saved before keeps its plain icon.
const JOBS = {
  id: "t_jobs",
  key: "jobs",
  label: "Jobs",
  obsolete: false,
  fields: [
    field("f_name", "name", "text"),
    field("f_done", "done", "yesno"),
    field("f_status", "status", "choice", { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } }),
    field("f_photo", "photo", "image")
  ]
};
const tables = [JOBS];
const DONE_ICON = '=row.done ? "check" : "clock"';
const DONE_TONE = '=row.done ? "success" : "neutral"';
const screenOf = (part) => ({ home: "a", screens: { a: { data: { all: { from: "jobs" } }, content: [part] } } });
const problems = (part) => checkApp(screenOf(part), tables).map((error) => [error.path, error.message]);
const list = (leading) => ({ type: "list", rows: "=data.all", title: "=row.name", leading, empty: "No jobs." });
const piece = (settings) => ({ type: "records", kind: "list", from: "jobs", name: "job", title: "=row.name", open: false, add: false, empty: "No jobs.", ...settings });
const at = "screens.a.content[0]";

test("a list's leading icon that is a formula of the row, with a tone formula, is accepted", () => {
  assert.deepEqual(problems(list({ icon: DONE_ICON, tone: DONE_TONE })), []);
});

test("a list's leading icon keeps a plain icon, as a list saved before tones has it", () => {
  assert.deepEqual(problems(list({ icon: "check" })), []);
});

test("a list's leading icon takes a tone word", () => {
  assert.deepEqual(problems(list({ icon: "check", tone: "warning" })), []);
});

test("a list's leading icon's tone that is no tone is refused, listing the tones", () => {
  assert.deepEqual(problems(list({ icon: DONE_ICON, tone: "scarlet" })), [[`${at}.leading.tone`, "is the icon's tone: one of success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one."]]);
});

test("a tone beside a leading avatar is refused: only an icon takes one", () => {
  assert.deepEqual(problems(list({ avatar: "=row.name", tone: "success" })), [[`${at}.leading`, 'is one of { "icon": "check" } (or a formula of the row giving an icon, with a "tone"), { "avatar": "=row.photo" } or { "checkbox": { "checked": "=row.done", "do": [steps], "undo": [steps] } }.']]);
});

test("a list's leading icon formula over a field its table hasn't is refused", () => {
  assert.deepEqual(problems(list({ icon: '=row.finished ? "check" : "clock"' })).map(([path]) => path), [`${at}.leading.icon`]);
});

test("a records piece's icon formula leads each row with that icon and its tone", () => {
  const part = expandPieces({ content: [piece({ icon: DONE_ICON, iconTone: DONE_TONE })] }, tables).content.find((node) => node.type === "list");
  assert.deepEqual(part.leading, { icon: DONE_ICON, tone: DONE_TONE });
});

test("a records piece's icon formula is accepted on a list", () => {
  assert.deepEqual(problems(piece({ icon: DONE_ICON, iconTone: DONE_TONE })), []);
});

test("a records piece's plain icon stays its label's, with the rows' avatars", () => {
  const [label, part] = expandPieces({ content: [piece({ label: "Jobs", icon: "box" })] }, tables).content;
  assert.deepEqual([label.icon, part.leading], ["box", { avatar: "=row.name" }]);
});

test("a records piece's icon formula on cards is refused: a row's icon leads a list's item", () => {
  assert.deepEqual(problems(piece({ kind: "cards", icon: DONE_ICON })), [[`${at}.icon`, "a row's own icon leads a list's item: use the list kind, or show its status with a chip."]]);
});

test("a records piece's icon formula beside a tick is refused: the tick's checkbox leads", () => {
  assert.deepEqual(problems(piece({ icon: DONE_ICON, tick: "done" })), [[`${at}.icon`, "a row's icon is the item's leading part, as a tick's checkbox and a picture are: keep one of them."]]);
});

test("a records piece's iconTone without a row icon is refused", () => {
  assert.deepEqual(problems(piece({ iconTone: "success" })), [[`${at}.iconTone`, `is the tone of each row's icon: give "icon" as a formula of the row too, such as ${JSON.stringify(DONE_ICON)}.`]]);
});

test("a cards piece's chip is accepted and shows on each card", () => {
  const cards = piece({ kind: "cards", chip: { value: "=row.status" } });
  assert.deepEqual(problems(cards), []);
  assert.deepEqual(expandPieces({ content: [cards] }, tables).content[0].chip, { value: "=row.status" });
});

test("a gallery piece's chip is accepted and shows on each tile", () => {
  const gallery = piece({ kind: "gallery", image: "=row.photo", chip: { value: "=row.status", tone: "primary" } });
  assert.deepEqual(problems(gallery), []);
  assert.deepEqual(expandPieces({ content: [gallery] }, tables).content[0].chip, { value: "=row.status", tone: "primary" });
});

test("a board piece's chip is accepted and shows on each card", () => {
  const board = { type: "records", kind: "board", from: "jobs", name: "job", column: "status", title: "=row.name", chip: { value: '=row.done ? "Paid" : "Owed"', tone: DONE_TONE } };
  assert.deepEqual(problems(board), []);
  assert.deepEqual(expandPieces({ content: [board] }, tables).content.find((part) => part.type === "board").chip, { value: '=row.done ? "Paid" : "Owed"', tone: DONE_TONE });
});

test("a feed piece takes no chip", () => {
  const notes = { ...JOBS, fields: [...JOBS.fields, field("f_written", "written", "datetime")] };
  const feed = { ...piece({ kind: "feed", time: "written", text: "=row.name" }), chip: { value: "=row.status" } };
  const refusals = checkApp(screenOf(feed), [notes]).map((error) => [error.path, error.message]);
  assert.deepEqual(refusals, [[`${at}.chip`, "the feed kind doesn't take chip; list, cards, gallery, board do."]]);
});

test("a board's chip tone that is no tone is refused", () => {
  const board = { type: "board", rows: "=data.all", groupBy: "status", title: "=row.name", chip: { value: "=row.status", tone: "scarlet" } };
  assert.deepEqual(problems(board), [[`${at}.chip.tone`, "is one of success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray, or a formula of the row giving one."]]);
});

test("a card's chip with a setting a chip hasn't is refused", () => {
  const cards = { type: "cards", rows: "=data.all", title: "=row.name", chip: { value: "=row.status", icon: "check" }, empty: "No jobs." };
  assert.deepEqual(problems(cards).map(([path]) => path), [`${at}.chip`]);
});

test("a board's chip and a list's leading icon are stored by the fields' ids", () => {
  const definition = {
    home: "a",
    screens: {
      a: {
        data: { all: { from: "jobs" } },
        content: [
          { type: "board", rows: "=data.all", groupBy: "status", title: "=row.name", chip: { value: "=row.status", tone: DONE_TONE } },
          list({ icon: DONE_ICON, tone: DONE_TONE })
        ]
      }
    }
  };
  const { errors, ids } = checkAppWithIds(definition, tables);
  assert.deepEqual(errors, []);
  const [board, rows] = ids.screens.a.content;
  assert.deepEqual([board.chip, rows.leading], [
    { value: "=row.f_status", tone: '=row.f_done ? "success" : "neutral"' },
    { icon: '=row.f_done ? "check" : "clock"', tone: '=row.f_done ? "success" : "neutral"' }
  ]);
});

const ROWS = [{ id: "1", name: "Fix the tap", done: true, status: "Done" }, { id: "2", name: "Paint the door", done: false, status: "To do" }];

/** What app_try shows of a screen holding `part` over the jobs. */
async function tried(part) {
  const runtime = { query: async () => ({ records: ROWS, total: ROWS.length }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const screen = { data: { all: { from: "jobs" } }, content: [part] };
  const prepared = { version: { draft: true }, definition: { home: "list", screens: { list: screen } }, tables, functions: undefined };
  return trial.tryScreen({ options: {} }, { slug: "jobs" }, { prepared, phone: true });
}

test("app_try's outline gives each row its leading icon and tone as worked out", async () => {
  const { shown } = await tried(list({ icon: DONE_ICON, tone: DONE_TONE }));
  assert.deepEqual(shown.parts[0].items, [
    { id: "1", title: "Fix the tap", icon: "check", iconTone: "success" },
    { id: "2", title: "Paint the door", icon: "clock", iconTone: "neutral" }
  ]);
});

test("app_try's outline gives each card its chip, with its value's own tone", async () => {
  const { shown } = await tried({ type: "cards", rows: "=data.all", title: "=row.name", chip: { value: "=row.status" }, empty: "No jobs." });
  assert.deepEqual(shown.parts[0].items, [
    { id: "1", title: "Fix the tap", chip: "Done", chipTone: "success" },
    { id: "2", title: "Paint the door", chip: "To do" }
  ]);
});

test("app_try's phone view says a row's icon and its tone", async () => {
  const { phone } = await tried(list({ icon: DONE_ICON, tone: DONE_TONE }));
  assert.deepEqual(phone.parts, ["list of 2: Fix the tap (a success check icon), Paint the door (a neutral clock icon)"]);
});
