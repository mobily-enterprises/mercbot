import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { createAppTests } from "../../packages/apps/src/server/appTests.js";
import { field } from "../support/appFields.mjs";

// An app's own tests (D-175): the shape the save check holds them to, the limits and their words, the table and field
// names that go by ids like the rest of the app, and what the app guide says of them.
const tables = [
  { id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_aisle", "aisle", "text")] },
  { id: "t_wants", key: "wants", label: "Wants", obsolete: false, fields: [field("w_item", "item", "link", { target: "t_items" }), field("w_done", "done", "yesno")] }
];

const app = (tests) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }, { screen: "items", label: "Items", icon: "box" }] },
  screens: {
    list: {
      data: { wants: { from: "wants" } },
      content: [
        { type: "input", label: "Add", icon: "add", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }] },
        { type: "list", rows: "=data.wants", title: "=row.item", leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }] } }, empty: "Nothing yet." }
      ]
    },
    items: {
      data: { all: { from: "items", sort: "name" } },
      content: [
        { type: "fab", label: "Add item", icon: "add", do: [{ openDialog: "add_item" }] },
        { type: "list", rows: "=data.all", title: "=row.name", empty: "No items." },
        { type: "dialog", key: "add_item", title: "New item", content: [{ type: "form", table: "items", fields: ["name"], buttons: [{ type: "button", label: "Save", emphasis: "primary", do: [{ create: { table: "items", values: "=form.values" } }, { closeDialog: "add_item" }] }] }] }
      ]
    }
  },
  ...(tests ? { tests } : {})
});
const good = () => ({
  name: "Typing adds an item",
  given: [{ table: "wants", values: { done: false } }],
  steps: [{ press: "Add (Enter)", typed: "milk", expect: { saved: [{ table: "items", action: "create", values: { name: "milk" } }], notify: "Added" } }],
  expect: { shows: ["milk"], hides: ["Bread"], screen: "list" }
});
const problems = (tests) => checkApp(app(tests), tables).map((error) => [error.path, error.message]);

test("an app with a good test passes the save check, and one with no tests does as before", () => {
  assert.deepEqual(problems([good()]), []);
  assert.deepEqual(problems(undefined), []);
  assert.deepEqual(problems([]), []);
});

test("more than 20 tests is refused, in words that say what to do", () => {
  const many = Array.from({ length: 21 }, (_, index) => ({ ...good(), name: `Test ${index}` }));
  assert.deepEqual(problems(many), [["tests", "At most 20 tests, and this app has 21: keep the few that guard what people do most, and fold or drop the rest."]]);
  assert.deepEqual(problems(many.slice(0, 20)), []);
});

test("more than 10 steps in a test is refused, naming the test", () => {
  const steps = Array.from({ length: 11 }, () => ({ press: "Add (Enter)", typed: "milk", expect: { notify: "Added" } }));
  assert.deepEqual(problems([{ name: "Everything", steps }]), [["tests[0].steps", '"Everything" has 11 steps and a test has at most 10: split it into tests that each prove one thing.']]);
  assert.deepEqual(problems([{ name: "Ten", steps: steps.slice(0, 10) }]), []);
});

test("two tests with the same name are refused, whatever their case", () => {
  assert.deepEqual(problems([good(), { ...good(), name: " typing ADDS an item " }]), [["tests[1].name", '"typing ADDS an item" is the name of test 1 too: give each test its own name.']]);
});

test("a screen or a button that doesn't exist is refused, with the ones that do", () => {
  const press = (step) => problems([{ name: "Try", steps: [{ ...step, expect: { notify: "x" } }] }]);
  assert.deepEqual(press({ screen: "nowhere" }), [["tests[0].steps[0].screen", '"nowhere" isn\'t a screen of this app. Screens: list, items.']]);
  assert.deepEqual(press({ screen: "constructor" }), [["tests[0].steps[0].screen", '"constructor" isn\'t a screen of this app. Screens: list, items.']]);
  assert.deepEqual(press({ press: "Add (enter)" }), []);
  assert.deepEqual(press({ press: "Remove" }), [["tests[0].steps[0].press", 'no button "Remove" on the screen list. Buttons: "Add (Enter)", "(tick)". If a button was renamed, change the test\'s press to match.']]);
  assert.deepEqual(press({ screen: "items", press: "Add item" }), []);
  assert.deepEqual(press({ screen: "items", press: "content/2/content/0/buttons/0/do" }), []);
  assert.deepEqual(press({ screen: "items", press: "Add (Enter)" }), [["tests[0].steps[0].press", 'no button "Add (Enter)" on the screen items. Buttons: "Add item", "Save". If a button was renamed, change the test\'s press to match.']]);
  const later = problems([{ name: "Try", steps: [{ press: "Add (Enter)", typed: "milk" }, { press: "Nonsense", expect: { notify: "x" } }] }]);
  assert.deepEqual(later, [["tests[0].steps[1].press", 'no screen has a button "Nonsense".']]);
  const ending = problems([{ name: "Try", steps: [{ press: "Add (Enter)", typed: "milk" }], expect: { screen: "nowhere" } }]);
  assert.deepEqual(ending, [["tests[0].expect.screen", '"nowhere" isn\'t a screen of this app. Screens: list, items.']]);
});

test("anything else malformed is refused where it is, in plain words", () => {
  const one = (entry) => problems([entry]);
  assert.deepEqual(problems("none"), [["tests", 'is a list of tests: [{ "name": "...", "steps": [{ "press": "...", "expect": {} }] }].']]);
  assert.deepEqual(problems(["a test"]), [["tests[0]", 'is a test: { "name": "...", "steps": [...], "expect"?: {...} }.']]);
  assert.deepEqual(one({ steps: [{ press: "Add (Enter)", expect: { notify: "x" } }] }), [["tests[0].name", "is the test's name, in words people read, up to 80 characters."]]);
  assert.deepEqual(one({ name: "Try", steps: [] }), [["tests[0].steps", 'needs at least one step: [{ "press": "<button>", "expect": {} }].']]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", expect: { notify: "x" } }], colour: "red" }), [["tests[0].colour", "isn't part of a test. It has: name, today, given, steps, expect."]]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", wait: 3, expect: { notify: "x" } }] }), [["tests[0].steps[0].wait", "isn't part of a step. It has: screen, params, state, press, list, values, row, typed, expect."]]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)" }] }), [["tests[0]", '"Try" checks nothing: give a step an expect, or the test one, saying what was saved or what the screen shows.']]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", expect: {} }] }), [["tests[0].steps[0].expect", "checks nothing: say what to check (saved, shows, hides, notify, screen) or leave it out."]]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", expect: { saved: [{ table: "wants", action: "delete" }] } }] }), [["tests[0].steps[0].expect.saved[0].action", "is one of create, update, markObsolete."]]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", expect: { shows: "Milk" } }] }), [["tests[0].steps[0].expect.shows", 'is a list of one to 10 texts (each up to 200 characters) the screen must show, such as ["Milk"].']]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", row: { name: { deep: 1 } }, expect: { notify: "x" } }] }), [["tests[0].steps[0].row.name", "is a plain value: text, a number, true, false or null."]]);
  assert.deepEqual(one({ name: "Try", steps: [{ press: "Add (Enter)", row: "17", expect: { notify: "x" } }] }), [], "a script's row may be named by its id or place");
});

test("an expect saves by table and field names, which the app stores by ids and shows by names again", () => {
  const written = app([good(), { name: "Ticking", steps: [{ press: "(tick)", row: { item: "Milk" }, expect: { saved: [{ table: "wants", action: "update", values: { done: true } }] } }] }]);
  const stored = toIds(written, tables);
  assert.deepEqual(stored.errors, []);
  assert.deepEqual(stored.definition.tests[0].given, [{ table: "t_wants", values: { w_done: false } }]);
  assert.deepEqual(stored.definition.tests[0].steps[0].expect.saved, [{ table: "t_items", action: "create", values: { f_name: "milk" } }]);
  assert.deepEqual(stored.definition.tests[1].steps[0].expect.saved, [{ table: "t_wants", action: "update", values: { w_done: true } }]);
  assert.deepEqual(stored.definition.tests[1].steps[0].row, { item: "Milk" }, "a row is named by what it shows, as a person names it");
  assert.deepEqual(toNames(stored.definition, tables).tests, written.tests, "and back, whole");
  const renamed = tables.map((table) => (table.id === "t_wants" ? { ...table, key: "to_get", fields: table.fields.map((entry) => (entry.id === "w_done" ? { ...entry, key: "got" } : entry)) } : table));
  assert.deepEqual(toNames(stored.definition, renamed).tests[1].steps[0].expect.saved, [{ table: "to_get", action: "update", values: { got: true } }], "a rename reaches the tests");
});

test("a test naming a table or field that doesn't exist is refused as the rest of the app is", () => {
  const wrong = [{ name: "Try", given: [{ table: "item", values: { name: "Milk" } }], steps: [{ press: "Add (Enter)", expect: { saved: [{ table: "wants", action: "create", values: { dnoe: true } }] } }] }];
  assert.deepEqual(problems(wrong), [
    ["tests[0].given[0].table", 'there is no table "item". Did you mean "items"?'],
    ["tests[0].steps[0].expect.saved[0].values.dnoe", 'wants has no field "dnoe". Did you mean "done"?']
  ]);
});

test("the app guide says what the tests are, in a line each", () => {
  const guide = appGuide({ name: "Pantry", definition: app([good(), { name: "Ticking", steps: [{ press: "(tick)", row: { item: "Milk" }, expect: { notify: "x" } }, { press: "(tick)", row: { item: "Milk" }, expect: { notify: "y" } }] }]), tables });
  const lines = guide.split("\n");
  const at = lines.indexOf("## Tests");
  assert.ok(at > 0, "a Tests section");
  assert.deepEqual(lines.slice(at, at + 4), [
    "## Tests",
    "Its tests replay what a person does and see what they get, on their own practice data, with each save and before Publish; the Builder keeps them with app_test_save and app_test_run.",
    "- Typing adds an item (1 step)",
    "- Ticking (2 steps)"
  ]);
  assert.ok(!appGuide({ name: "Pantry", definition: app(), tables }).includes("## Tests"), "no section without tests");
});

// A test run that fails for the server's own reason (the database gone mid-step) is no failing test: it stays the
// server's error, never a "Not published: Test …" refusal in the database's words.
const runWith = ({ tryScreen, create }) => createAppTests({
  apps: { get: async () => ({ app: { id: "a_1", slug: "shop" }, version: { id: "v_1", draft: true }, definition: app([good()]), tables }) },
  // Its draft as the run prepares it once (trial.prepare), here as given.
  trial: { tryScreen, prepare: async (_ctx, loaded) => loaded },
  gate: { create, get: async () => null },
  practices: { forTest: () => ({ practice: () => ({ changes: [] }), empty: async () => {}, drop: async () => {} }) }
});

test("a test step that fails for the server's own reason stays the server's error, never a failing test in its words", async () => {
  const lost = new Error("Connection terminated unexpectedly");
  const tests = runWith({ tryScreen: async () => { throw lost; }, create: async () => ({ id: "1" }) });
  assert.equal(await tests.run({ options: {} }, { slug: "shop" }).catch((thrown) => thrown), lost);
});

test("a test's starting record that fails for the server's own reason stays the server's error, never a failing test in its words", async () => {
  const lost = new Error("Connection terminated unexpectedly");
  const tests = runWith({ tryScreen: async () => ({ shown: { screen: "list", parts: [] } }), create: async () => { throw lost; } });
  assert.equal(await tests.run({ options: {} }, { slug: "shop" }).catch((thrown) => thrown), lost);
});

test("a test step refused for the person's reason still fails the test, in the refusal's words", async () => {
  const refusal = Object.assign(new Error("Type something to add first."), { statusCode: 400, code: "apps_input_empty" });
  const tests = runWith({ tryScreen: async () => { throw refusal; }, create: async () => ({ id: "1" }) });
  const outcome = await tests.run({ options: {} }, { slug: "shop" });
  assert.deepEqual(outcome.results, [{ name: "Typing adds an item", ok: false, step: 1, why: 'Test "Typing adds an item", step 1: Type something to add first.' }]);
});

test("a saved test presses a box's − typed with a keyboard's hyphen", () => {
  const box = { type: "input", label: "Left", inputType: "number", step: 10, value: "=40", onSave: [{ notify: "=string(input.value)" }] };
  const steps = (press) => checkApp({ home: "box", screens: { box: { content: [box] } }, tests: [{ name: "Less", steps: [{ press, expect: { notify: "30" } }] }] }, tables).map((error) => [error.path, error.message]);
  assert.deepEqual([steps("Left −"), steps("Left -")], [[], []]);
});

// One button whose words are a formula says a state once (bodges.js): a test presses it by the words it shows, either of
// them, as a person reads it (the course eval's Builder was told its only name was the formula).
test("a saved test presses a button whose label is a formula by any of the words it shows", () => {
  const toggle = { type: "button", label: '=state.done ? "Mark as not done" : "Mark as done"', do: [{ set: { state: "done", value: "=!state.done" } }, { notify: "Changed" }] };
  const screen = { state: { done: { type: "bool", default: false } }, content: [toggle] };
  const steps = (press) => checkApp({ home: "lesson", screens: { lesson: screen }, tests: [{ name: "Done", steps: [{ press, expect: { notify: "Changed" } }] }] }, tables).map((error) => [error.path, error.message]);
  assert.deepEqual([steps("Mark as done"), steps("mark as NOT done")], [[], []]);
  assert.deepEqual(
    steps("Done"),
    [["tests[0].steps[0].press", 'no button "Done" on the screen lesson. Buttons: "Mark as not done", "Mark as done". If a button was renamed, change the test\'s press to match.']],
    "words it never shows are no name of it, and the refusal lists the words it shows, never its formula"
  );
});
