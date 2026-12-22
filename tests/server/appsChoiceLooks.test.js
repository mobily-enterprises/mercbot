import assert from "node:assert/strict";
import test from "node:test";
import { choiceLook, choicesWithLooks, splitChoices } from "../../packages/apps/src/shared/choiceLooks.js";
import { templateTables } from "../../packages/apps/src/server/appCatalogue.js";
import { createTrial } from "../../packages/apps/src/server/trial.js";
import { field } from "../support/appFields.mjs";

// A choice field's values carry their own look (D-334): a field's choices are plain words, as ever, or
// { "value", "tone"?, "colour"?, "icon"? }, the field keeping its choices as words and each look by its choice's words, so
// a chip of "=row.status" is green on "Done" with no tone formula. A field saved before looks has none.

test("a field's choices given as plain words keep their words and no looks, as a field saved before looks", () => {
  assert.deepEqual(splitChoices(["To do", " Done ", "To do", ""]), { values: ["To do", "Done"], looks: {}, problem: null });
});

test("a field's choices given with looks keep their words, and each look by its choice's words", () => {
  const given = ["To do", { value: "Doing", tone: "warning", icon: "clock" }, { value: "Done", tone: "success" }, { value: "Parked", colour: "grey" }];
  assert.deepEqual(splitChoices(given), {
    values: ["To do", "Doing", "Done", "Parked"],
    looks: { Doing: { tone: "warning", icon: "clock" }, Done: { tone: "success" }, Parked: { colour: "grey" } },
    problem: null
  });
});

test("a choice's tone that isn't a chip's is refused, naming the choice and the tones", () => {
  assert.equal(
    splitChoices([{ value: "Done", tone: "rainbow" }]).problem,
    'The choice "Done" has the tone "rainbow": a tone is one of success, neutral, warning, danger, primary, red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray.'
  );
});

test("a choice's colour that isn't a named colour is refused", () => {
  assert.equal(
    splitChoices([{ value: "Done", colour: "chartreuse" }]).problem,
    'The choice "Done" has the colour "chartreuse": a colour is one of red, orange, amber, yellow, green, teal, blue, indigo, purple, pink, brown, grey, gray.'
  );
});

test("a choice's icon that isn't one the platform draws is refused", () => {
  assert.equal(
    splitChoices([{ value: "Done", icon: "unicorn" }]).problem,
    'The choice "Done" has the icon "unicorn", which isn\'t one: an icon is a part icon (such as check, clock or alert) or an app icon.'
  );
});

test("a choice with a setting a look hasn't is refused", () => {
  assert.equal(splitChoices([{ value: "Done", label: "Finished" }]).problem, 'The choice "Done" has "label": a choice has only its value, and a tone, a colour and an icon.');
});

test("a value's look is its choice's, and none on a field saved before looks", () => {
  const looked = field("f_status", "status", "choice", { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } });
  const older = field("f_status", "status", "choice", { choices: ["To do", "Done"] });
  assert.deepEqual([choiceLook(looked, "Done"), choiceLook(looked, "To do"), choiceLook(older, "Done")], [{ tone: "success" }, null, null]);
});

test("a field's choices are written back with their looks, as a template or a bot reads them", () => {
  assert.deepEqual(choicesWithLooks({ choices: ["To do", "Done"], looks: { Done: { tone: "success" } } }), ["To do", { value: "Done", tone: "success" }]);
  assert.deepEqual(choicesWithLooks({ choices: ["To do", "Done"] }), ["To do", "Done"]);
});

test("a template's choices with looks reach its tables as words, with their looks beside them", () => {
  const template = { key: "jobs", tables: [{ key: "jobs", fields: [{ key: "status", type: "choice", choices: ["To do", { value: "Done", tone: "success" }] }] }] };
  const [status] = templateTables(template)[0].fields;
  assert.deepEqual([status.options.choices, status.options.looks], [["To do", "Done"], { Done: { tone: "success" } }]);
});

const JOBS = (status) => ({ id: "t_jobs", key: "jobs", label: "Jobs", obsolete: false, fields: [field("f_name", "name", "text"), status] });
const ROWS = [{ id: "1", name: "Fix the tap", status: "Done" }, { id: "2", name: "Paint the door", status: "To do" }];

/** What app_try shows of a list of jobs whose rows end in a chip, `chip` (the jobs' status), over a table with `status`. */
async function tried(status, chip = { value: "=row.status" }) {
  const runtime = { query: async () => ({ records: ROWS, total: ROWS.length }), action: async () => ({ effects: [] }) };
  const trial = createTrial({ apps: {}, runtime, scripts: {} });
  const screen = { data: { jobs: { from: "jobs" } }, content: [{ type: "list", rows: "=data.jobs", title: "=row.name", trailing: { chip }, empty: "No jobs." }] };
  const prepared = { version: { draft: true }, definition: { home: "list", screens: { list: screen } }, tables: [JOBS(status)], functions: undefined };
  return trial.tryScreen({ options: {} }, { slug: "jobs" }, { prepared, phone: true });
}

test("app_try's outline gives a row's chip its value's tone, with no tone on the part", async () => {
  const { shown } = await tried(field("f_status", "status", "choice", { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } }));
  assert.deepEqual(shown.parts[0].items, [
    { id: "1", title: "Fix the tap", chip: "Done", chipTone: "success" },
    { id: "2", title: "Paint the door", chip: "To do" }
  ]);
});

test("app_try's outline gives a row's chip the part's own tone over its value's", async () => {
  const status = field("f_status", "status", "choice", { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } });
  const { shown } = await tried(status, { value: "=row.status", tone: "danger" });
  assert.deepEqual(shown.parts[0].items.map((item) => item.chipTone), ["danger", "danger"]);
});

test("app_try's outline gives no tone to a chip of a field saved before looks", async () => {
  const { shown } = await tried(field("f_status", "status", "choice", { choices: ["To do", "Done"] }));
  assert.deepEqual(shown.parts[0].items, [
    { id: "1", title: "Fix the tap", chip: "Done" },
    { id: "2", title: "Paint the door", chip: "To do" }
  ]);
});

test("app_try's phone view says a row's chip and its tone", async () => {
  const { phone } = await tried(field("f_status", "status", "choice", { choices: ["To do", "Done"], looks: { Done: { tone: "success" } } }));
  assert.deepEqual(phone.parts, ["list of 2: Fix the tap (a success chip: Done), Paint the door (a chip: To do)"]);
});
