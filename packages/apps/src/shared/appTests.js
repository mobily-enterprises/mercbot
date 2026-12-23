import { isObject } from "./definitions.js";
import { expandLines } from "./lines.js";
import { buttonsOf, listNames, onList, pressNames, shownLabels } from "./presses.js";

// An app's own tests (D-175): `tests` in its definition, versioned, forked and published with it. A test is a short
// replay of what a person does and sees, run with no AI and no browser on a fresh practice copy (server/appTests.js).
// This is the save check: the shape and the limits, said in plain words so a cheap model can fix what it wrote. Which
// tables and fields `expect.saved` and `given` name is the name check's (definitions.js), as for the rest of the app.
//
//   { "name": "Typing 2 milk adds it",
//     "given": [{ "table": "items", "values": { "name": "Milk" } }],
//     "steps": [{ "press": "Add (Enter)", "typed": "2 milk", "expect": { "saved": [{ "table": "wants", "action": "create" }] } }],
//     "expect": { "shows": ["Milk"] } }
export const TEST_LIMITS = Object.freeze({ tests: 20, steps: 10, given: 30, name: 80, texts: 10, text: 200, saved: 10, row: 5 });
export const SAVED_ACTIONS = Object.freeze(["create", "update", "markObsolete"]);
const TEST_KEYS = ["name", "today", "given", "steps", "expect"];
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
// A day that is on the calendar: Date.parse takes "2026-02-30" as 2 March, so the day must read back as written.
function isDay(value) {
  const time = typeof value === "string" && DAY.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === value;
}
const STEP_KEYS = ["screen", "params", "state", "press", "list", "values", "row", "typed", "expect"];
const EXPECT_KEYS = ["saved", "shows", "hides", "notify", "screen"];
const isPlain = (value) => value === null || ["string", "number", "boolean"].includes(typeof value);
const listOf = (items, limit = 12) => `${items.slice(0, limit).join(", ")}${items.length > limit ? ", ..." : ""}`;

/** The name a test is told apart by: its words, trimmed and lower case. */
export const testKey = (name) => String(name ?? "").trim().toLowerCase();

/**
 * Checks `definition.tests`, reporting each problem at its place.
 * @param {object} definition the app, by names
 * @param {{ report: (path: string, message: string) => void }} how
 */
export function checkAppTests(definition, { report }) {
  const { tests } = definition;
  if (tests === undefined) return;
  if (!Array.isArray(tests)) return report("tests", 'is a list of tests: [{ "name": "...", "steps": [{ "press": "...", "expect": {} }] }].');
  const screens = isObject(definition.screens) ? definition.screens : {};
  const screenKeys = Object.keys(screens);
  const screenWords = `Screens: ${listOf(screenKeys)}.`;
  // Each screen as it runs (its line items as the buttons and lists they stand for, lines.js) and its buttons, found once
  // for all the steps that press on it.
  const found = { running: new Map(), buttons: new Map() };
  const runningOf = (key) => (found.running.has(key) ? found.running.get(key) : found.running.set(key, expandLines(screens[key])).get(key));
  const buttonsOn = (key) => (found.buttons.has(key) ? found.buttons.get(key) : found.buttons.set(key, buttonsOf(runningOf(key))).get(key));
  if (tests.length > TEST_LIMITS.tests) {
    report("tests", `At most ${TEST_LIMITS.tests} tests, and this app has ${tests.length}: keep the few that guard what people do most, and fold or drop the rest.`);
  }
  const unknownKeys = (path, value, allowed, what) => {
    for (const key of Object.keys(value).filter((entry) => !allowed.includes(entry))) {
      report(`${path}.${key}`, `isn't part of ${what}. It has: ${allowed.join(", ")}.`);
    }
  };
  const plainValues = (path, values, { lists = false } = {}) => {
    if (!isObject(values)) return report(path, 'is an object of field names and the values they get, such as { "name": "Milk" }.');
    for (const [key, value] of Object.entries(values)) {
      if (lists && Array.isArray(value) && value.every((item) => typeof item === "string")) continue;
      if (!isPlain(value)) report(`${path}.${key}`, `is a plain value: text, a number, true, false or null${lists ? ", or a list of texts" : ""}.`);
    }
  };
  const named = (path, value) => {
    if (typeof value !== "string" || !(Object.hasOwn(screens, value) && isObject(screens[value]))) report(path, `"${value}" isn't a screen of this app. ${screenWords}`);
  };

  const checkExpect = (path, expect) => {
    if (!isObject(expect)) return report(path, 'is an object of what to check: { "saved": [...], "shows": [...], "hides": [...], "notify": "...", "screen": "..." }.');
    unknownKeys(path, expect, EXPECT_KEYS, "what a test can check");
    if (!Object.keys(expect).length) report(path, `checks nothing: say what to check (${EXPECT_KEYS.join(", ")}) or leave it out.`);
    if (expect.saved !== undefined) {
      if (!Array.isArray(expect.saved) || expect.saved.length > TEST_LIMITS.saved) {
        report(`${path}.saved`, `is a list of at most ${TEST_LIMITS.saved} saves: [{ "table": "wants", "action": "create", "values": { "name": "Milk" } }]; an empty list says nothing was saved.`);
      } else {
        expect.saved.forEach((entry, index) => {
          const at = `${path}.saved[${index}]`;
          if (!isObject(entry)) return report(at, 'is { "table": "<table>", "action": "create", "values"?: { "<field>": <value> } }.');
          unknownKeys(at, entry, ["table", "action", "values"], "a save");
          if (typeof entry.table !== "string" || !entry.table) report(`${at}.table`, "names the table that was changed.");
          if (!SAVED_ACTIONS.includes(entry.action)) report(`${at}.action`, `is one of ${SAVED_ACTIONS.join(", ")}.`);
          if (entry.values !== undefined) plainValues(`${at}.values`, entry.values);
        });
      }
    }
    for (const key of ["shows", "hides"]) {
      if (expect[key] === undefined) continue;
      const texts = expect[key];
      if (!Array.isArray(texts) || !texts.length || texts.length > TEST_LIMITS.texts || !texts.every((text) => typeof text === "string" && text.trim() && text.length <= TEST_LIMITS.text)) {
        report(`${path}.${key}`, `is a list of one to ${TEST_LIMITS.texts} texts (each up to ${TEST_LIMITS.text} characters) the screen ${key === "shows" ? "must show" : "must not show"}, such as ["Milk"].`);
      }
    }
    if (expect.notify !== undefined && (typeof expect.notify !== "string" || !expect.notify.trim())) report(`${path}.notify`, "is the words of the notice a person sees.");
    if (expect.screen !== undefined) named(`${path}.screen`, expect.screen);
  };

  const checkStep = (path, step, first) => {
    if (!isObject(step)) return report(path, 'is a step: { "press": "<button>", "values"?, "row"?, "typed"?, "expect"? }.');
    unknownKeys(path, step, STEP_KEYS, "a step");
    if (step.screen !== undefined) named(`${path}.screen`, step.screen);
    if (step.params !== undefined) plainValues(`${path}.params`, step.params);
    // A multiple select's screen value is a list of texts (D-283, amended 2026-12-16).
    if (step.state !== undefined) plainValues(`${path}.state`, step.state, { lists: true });
    if (step.values !== undefined) plainValues(`${path}.values`, step.values);
    if (step.typed !== undefined && (typeof step.typed !== "string" || step.typed.length > 500)) report(`${path}.typed`, "is the text typed into a quick-add box, up to 500 characters.");
    if (step.row !== undefined) {
      const byValues = isObject(step.row);
      if (byValues && (!Object.keys(step.row).length || Object.keys(step.row).length > TEST_LIMITS.row)) {
        report(`${path}.row`, `names a row by up to ${TEST_LIMITS.row} of its values, such as { "name": "Milk" }.`);
      } else if (byValues) {
        plainValues(`${path}.row`, step.row);
      } else if (typeof step.row !== "string" || !step.row) {
        report(`${path}.row`, 'names the row the press is on by its values, such as { "name": "Milk" }; never by a fixed id.');
      }
    }
    // A press on one of a screen's lists (D-175, amended 2026-12-12): the list named by its query, heading or tab's title.
    const listed = typeof step.list === "string" && step.list.trim() && step.list.length <= 200;
    if (step.list !== undefined && (!listed || step.press === undefined)) {
      report(`${path}.list`, 'names the list a press is on, by the heading above it, its tab\'s title or its query, with the press: { "list": "Got today", "press": "(untick)" }.');
    }
    if (step.press !== undefined) {
      if (typeof step.press !== "string" || !step.press.trim() || step.press.length > 200) return report(`${path}.press`, "is a button's label or its press path.");
      const list = listed ? step.list : null;
      const onIts = (key) => onList(runningOf(key), buttonsOn(key), list);
      // The screen the step is on is known when it says so, or for the first step, on the app's home screen.
      const on = step.screen ?? (first ? definition.home : null);
      if (on !== null && screens[on]) {
        const buttons = onIts(on);
        if (list !== null && !buttons.length) {
          const lists = [...new Set(buttonsOn(on).flatMap((button) => listNames(runningOf(on), button.press)))].map((name) => `"${name}"`);
          report(`${path}.list`, `no list "${list}" with a button to press on the screen ${on}. Its lists, by their query, heading or tab: ${listOf(lists)}.`);
        } else if (!pressNames(buttons, step.press)) {
          const place = list === null ? `the screen ${on}` : `the list "${list}" of the screen ${on}`;
          report(`${path}.press`, `no button "${step.press}" on ${place}. Buttons: ${listOf(buttons.flatMap((button) => shownLabels(button.label)).map((label) => `"${label}"`))}. If a button was renamed, change the test's press to match.`);
        }
      } else if (on === null && !screenKeys.some((key) => pressNames(onIts(key), step.press))) {
        report(`${path}.press`, `no screen has a button "${step.press}"${list === null ? "" : ` on a list "${list}"`}.`);
      }
    }
    if (step.expect !== undefined) checkExpect(`${path}.expect`, step.expect);
  };

  const seen = new Map();
  tests.slice(0, TEST_LIMITS.tests * 2).forEach((test, index) => {
    const path = `tests[${index}]`;
    if (!isObject(test)) return report(path, 'is a test: { "name": "...", "steps": [...], "expect"?: {...} }.');
    unknownKeys(path, test, TEST_KEYS, "a test");
    // The day it runs on, for a test about dates: replayed tomorrow, it sees the same (D-175, amended).
    if (test.today !== undefined && !isDay(test.today)) {
      report(`${path}.today`, 'is the day the test runs on, "YYYY-MM-DD", such as "2026-06-01": give it to a test about dates, so it passes on any day it\'s run.');
    }
    const name = typeof test.name === "string" ? test.name.trim() : "";
    if (!name || name.length > TEST_LIMITS.name) report(`${path}.name`, `is the test's name, in words people read, up to ${TEST_LIMITS.name} characters.`);
    else if (seen.has(testKey(name))) report(`${path}.name`, `"${name}" is the name of test ${seen.get(testKey(name)) + 1} too: give each test its own name.`);
    else seen.set(testKey(name), index);
    const label = name ? `"${name}"` : "this test";
    if (!Array.isArray(test.steps) || !test.steps.length) {
      report(`${path}.steps`, "needs at least one step: [{ \"press\": \"<button>\", \"expect\": {} }].");
    } else {
      if (test.steps.length > TEST_LIMITS.steps) {
        report(`${path}.steps`, `${label} has ${test.steps.length} steps and a test has at most ${TEST_LIMITS.steps}: split it into tests that each prove one thing.`);
      }
      test.steps.slice(0, TEST_LIMITS.steps * 2).forEach((step, place) => checkStep(`${path}.steps[${place}]`, step, place === 0));
    }
    if (test.given !== undefined) {
      if (!Array.isArray(test.given) || test.given.length > TEST_LIMITS.given) {
        report(`${path}.given`, `is a list of at most ${TEST_LIMITS.given} records the test starts with: [{ "table": "items", "values": { "name": "Milk" } }].`);
      } else {
        test.given.forEach((entry, place) => {
          const at = `${path}.given[${place}]`;
          if (!isObject(entry)) return report(at, 'is { "table": "<table>", "values": { "<field>": <value> } }.');
          unknownKeys(at, entry, ["table", "values"], "a starting record");
          if (typeof entry.table !== "string" || !entry.table) report(`${at}.table`, "names the table the record is in.");
          plainValues(`${at}.values`, entry.values ?? {});
        });
      }
    }
    if (test.expect !== undefined) checkExpect(`${path}.expect`, test.expect);
    const expects = [test.expect, ...(Array.isArray(test.steps) ? test.steps.map((step) => step?.expect) : [])];
    const checks = expects.some((expect) => isObject(expect));
    if (Array.isArray(test.steps) && test.steps.length && !checks) {
      report(path, `${label} checks nothing: give a step an expect, or the test one, saying what was saved or what the screen shows.`);
    }
  });
}

/** A test's steps in a few words, for the app guide and the Builder's lists: "3 steps". */
export const stepWords = (test) => `${test.steps?.length ?? 0} step${test.steps?.length === 1 ? "" : "s"}`;

/** What a press set on its screen, from its effects: { <screen value>: its new value }. */
export const setsOf = (effects) => Object.fromEntries(
  (effects ?? []).filter((effect) => effect.set).map((effect) => [effect.set.state, effect.set.value])
);

/**
 * Whether a value a screen or a save has matches what a test says it should be: text ignoring case and the spaces round
 * it, a number as a number, a link by the title it shows, null for what's empty.
 */
export function sameValue(actual, expected) {
  const shown = isObject(actual) && "label" in actual ? actual.label : actual;
  if (expected === null) return shown === null || shown === undefined || shown === "";
  if (typeof expected === "boolean") return shown === expected;
  if (typeof expected === "number") return shown !== null && shown !== "" && Number(shown) === expected;
  return String(shown ?? "").trim().toLowerCase() === String(expected).trim().toLowerCase();
}
