import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { controlClasses } from "../../packages/apps/src/shared/choices.js";
import { toIds, toNames } from "../../packages/apps/src/shared/definitions.js";
import { expandApp } from "../../packages/apps/src/shared/library.js";
import { checkStyle } from "../../packages/apps/src/server/appStyle.js";
import { field } from "../support/appFields.mjs";

// A screen's main task comes first, and what's behind it stays faint (D-283; the owner, 7 Dec 2026, on a Builder's "Vet
// Nursing Practice": 23 topics as a wall of chips pushed the question a whole phone screen down, over pink paw prints
// too dark to read past). Choosing among more than 6 things is a select, one line opening a menu (several ticked with
// "multiple"); chips or buttons for more are refused, naming it; and a pattern or picture behind the app's words is drawn
// at 6% strength at most, so it stays within 1.15:1 of the page in light and dark mode.
const AREAS = ["Anaesthesia", "Analgesia", "Fluids", "Pharmacology", "Surgery", "Imaging", "Dentistry", "Nutrition", "Triage"];
const tables = [
  { id: "t_topics", key: "topics", label: "Topics", obsolete: false, fields: [field("f_tname", "name", "text", { required: true })] },
  {
    id: "t_questions",
    key: "questions",
    label: "Questions",
    obsolete: false,
    fields: [
      field("f_question", "question", "text", { required: true }), field("f_topic", "topic", "link", { target: "t_topics" }),
      field("f_area", "area", "choice", { choices: AREAS }), field("f_level", "level", "choice", { choices: AREAS.slice(0, 6) })
    ]
  }
];
const question = { type: "text", value: "=data.q.question", size: "title" };
const app = (content, { data = {}, state = { topic: { type: "string", default: "" } } } = {}) => ({
  home: "practice",
  navigation: { items: [{ screen: "practice", label: "Practice", icon: "idea" }] },
  screens: {
    practice: { state, data: { topics: { from: "topics", sort: "name" }, q: { record: "questions", id: "=state.topic" }, ...data }, content }
  }
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const chips = (rows, label = "=row.key") => ({ type: "chips", rows, label, selected: "=state.topic == row.key", do: [{ set: { state: "topic", value: "=row.key" } }] });

test("chips over a choice field of more than 6 choices are refused, naming the select", () => {
  assert.deepEqual(messages(app([chips("=data.areas"), question], { data: { areas: { from: "questions", groupBy: "area" } } })), [
    'screens.practice.content[0]: chips are for 6 choices at most; "area" has 9, a wall that pushes the screen\'s main content below a phone\'s first screen. ' +
      'Use a select, one line opening a menu of them: { "type": "select", "label": "<what it picks>", "bind": "state.<a list screen value>", "rows": "=data.areas", "option": "=row.key", "multiple": true } ' +
      '("multiple" ticks several; nothing ticked means all), above the screen\'s main content.'
  ]);
});

test("chips over a choice field of 6 choices still pass", () => {
  assert.deepEqual(messages(app([chips("=data.levels"), question], { data: { levels: { from: "questions", groupBy: "level" } } })), []);
});

test("seven buttons that each set the same screen value are refused, naming the select", () => {
  const pick = (name) => ({ type: "button", label: name, do: [{ set: { state: "topic", value: name } }] });
  assert.deepEqual(messages(app([{ type: "grid", columns: 2, content: AREAS.slice(0, 7).map(pick) }, question])), [
    "screens.practice.content[0].content[6]: 7 buttons set state.topic, one choice among many: a wall of buttons that pushes the screen's main content below a phone's first screen. " +
      'Use a select, one line opening a menu of them: { "type": "select", "label": "<what it picks>", "bind": "state.topic", "rows": "=data.<a list of the choices>", "option": "=row.name" }, above the screen\'s main content.'
  ]);
  assert.deepEqual(messages(app([{ type: "grid", columns: 2, content: AREAS.slice(0, 6).map(pick) }, question])), [], "six are fine");
});

test("a select picks one of a query's rows into a text screen value, or several into a list one, its option a formula of the row", () => {
  const select = { type: "select", label: "Topics", bind: "state.topics", rows: "=data.topics", option: "=row.name", multiple: true };
  const definition = app([select, question], { state: { topic: { type: "string", default: "" }, topics: { type: "list", default: [] } } });
  assert.deepEqual(messages(definition), []);
  // Stored by ids, shown by names, as every row formula is (D-35).
  const { definition: stored, errors } = toIds(definition, tables);
  assert.deepEqual(errors, []);
  assert.equal(stored.screens.practice.content[0].option, "=row.f_tname");
  assert.equal(toNames(stored, tables).screens.practice.content[0].option, "=row.name");
  // A totals query's groups too, by their key.
  const grouped = app([{ type: "select", label: "Area", bind: "state.topic", rows: "=data.areas", option: "=row.key", value: "=row.key" }, question], { data: { areas: { from: "questions", groupBy: "area" } } });
  assert.deepEqual(messages(grouped), []);
});

test("a select's words, screen value, option and multiple are each checked", () => {
  const select = { type: "select", label: "", bind: "state.count", rows: "=data.topics", option: "", multiple: "yes" };
  const state = { topic: { type: "string", default: "" }, count: { type: "double", default: 0 } };
  assert.deepEqual(messages(app([select, question], { state })), [
    'screens.practice.content[0].label: is the menu\'s name in one to three words, such as "Topics".',
    "screens.practice.content[0].bind: must be state.<name> of a declared text screen value: what's picked.",
    'screens.practice.content[0].option: is each choice\'s words: a formula of the row such as "=row.name".',
    "screens.practice.content[0].multiple: is true to tick several (kept as a list), or false for one."
  ]);
});

test("a piece's filter chips are named for the select they become past 6 values", () => {
  const piece = { type: "records", kind: "list", from: "questions", name: "question", title: "=row.question", filter: "topic", open: false, add: false, empty: "No questions yet." };
  const screen = expandApp(app([piece]), tables).screens.practice;
  assert.deepEqual(screen.content.map((part) => [part.type, part.menu]), [["chips", "topic"], ["list", undefined]], "one part still: the screen's places stay where its tests press them");
  assert.deepEqual(messages(app([piece])), [], "it passes the save check");
});

// A pink paw print, as the Builder drew the Vet app's background: an SVG in a data URL, its colour written %23-encoded.
const PAW = (opacity) => `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='64' height='64'%3E%3Cg fill='%23e91e63' fill-opacity='${opacity}'%3E%3Ccircle cx='20' cy='20' r='6'/%3E%3Ccircle cx='44' cy='20' r='6'/%3E%3Cellipse cx='32' cy='42' rx='12' ry='10'/%3E%3C/g%3E%3C/svg%3E")`;
const refused = (css) => checkStyle(css, { rails: true }).errors.map((error) => `${error.path}: ${error.message}`);
const FAINT = "what's behind content stays faint, at most 6% (a contrast of 1.15:1 with the page, in light and dark mode), so the words stay what people see. " +
  "Draw its colours at 6% or less, such as fill-opacity='0.06' in an SVG or rgba(var(--v-theme-primary), 0.06), and say the numbers when asked to make it lighter.";

test("a pattern behind the app's words stronger than 6% is refused with its strength", () => {
  assert.deepEqual(refused(`:root {\n  background-image: ${PAW(0.35)};\n}`), [`style (line 2): "background-image" draws a pattern behind the app's words at 35% strength: ${FAINT}`]);
  // Its colour without an opacity is drawn whole; a group's opacity and the shape's multiply.
  assert.deepEqual(refused(`.x-page { background: ${PAW(1).replace("fill-opacity='1'", "opacity='0.5'")} repeat }`), [`style (line 1): "background" draws a pattern behind the app's words at 50% strength: ${FAINT}`]);
});

// The Builder's live rebuild (7 Dec 2026), asked for lighter paws, took them from 35% to 12%: still pink on pink.
test("paws at 12% over a tinted page are refused; at 5%, the owner's faint, they pass", () => {
  const tinted = (opacity) => `:root { background: ${PAW(opacity)}, rgb(var(--v-theme-primary-container)) }`;
  assert.deepEqual(refused(tinted(0.12)), [`style (line 1): "background" draws a pattern behind the app's words at 12% strength: ${FAINT}`]);
  assert.deepEqual(refused(tinted(0.05)), []);
});

test("a pattern at 6% passes, and the rule's own opacity counts", () => {
  assert.deepEqual(refused(`:root { background-image: ${PAW(0.06)} }`), []);
  assert.deepEqual(refused(`.x-paws::before { background-image: ${PAW(0.5)}; opacity: 0.1 }`), [], "50% faded to a tenth: 5%");
  assert.deepEqual(refused(`.x-paws::before { background-image: ${PAW(0.5)}; opacity: 0.2 }`), [`style (line 1): "background-image" draws a pattern behind the app's words at 10% strength: ${FAINT}`]);
});

test("a gradient over the app's area stronger than 6% is refused; a part's own surface isn't a pattern", () => {
  assert.deepEqual(refused(":root { background: radial-gradient(rgba(var(--v-theme-primary), 0.2) 2px, transparent 2px) 0 0 / 16px 16px }"), [
    `style (line 1): "background" draws a pattern behind the app's words at 20% strength: ${FAINT}`
  ]);
  assert.deepEqual(refused(":root { background: radial-gradient(rgba(var(--v-theme-primary), 0.05) 2px, transparent 2px) 0 0 / 16px 16px }"), []);
  assert.deepEqual(refused(".x-hero > * { background: linear-gradient(rgb(var(--v-theme-primary-container)), rgb(var(--v-theme-secondary-container))) }"), []);
});

test("a picture behind the app's words that can't be measured is refused unless its rule fades it", () => {
  const png = 'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")';
  assert.deepEqual(refused(`:root { background-image: ${png} }`), [
    'style (line 1): "background-image" draws a picture behind the app\'s words whose strength can\'t be measured: ' +
      "what's behind content stays faint, at most 6% (a contrast of 1.15:1 with the page, in light and dark mode), so the words stay what people see. " +
      "Draw it as an SVG whose colours are at 6% or less, or give its rule opacity: 0.06 or less."
  ]);
  assert.deepEqual(refused(`.x-photo::before { background-image: ${png}; opacity: 0.06 }`), []);
});

test("the Builder's guide puts the main task first, picks among many with a select, and keeps backgrounds faint by numbers", async () => {
  const guide = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  for (const phrase of [
    "on a 390 px phone the screen's main task (the question and its answers, the list) is in the first screen",
    "Choosing among more than 6 things is a select",
    '{ "type": "select", "label": "Topics", "bind": "state.topics", "rows": "=data.topics", "option": "=row.name", "multiple": true }',
    "never a wall of chips or buttons",
    "at most 6% strength",
    "say the numbers before and after",
    "Every control looks tappable",
    "never add or remove an arrow",
    "You can't see screens: app_try's \"phone\" is what a 390 px phone shows",
    "Tell the person what it says, never what you meant to make."
  ]) assert.ok(guide.includes(phrase), phrase);
});

// Every control looks tappable (D-283; the Builder's live rebuild drew its topic picker as "Topics: All" in small grey
// text, no border, no ▾): a button, select, input, chips or FAB keeps the platform's Material 3 shape, so a style can't
// take its container, border or colours away by the class it gave the part.
test("a style that restyles a control part by its class is refused: a control keeps the platform's shape", () => {
  const picker = { type: "button", label: "=\"Topics: \" + state.topic", emphasis: "subtle", class: "pick", do: [{ openDialog: "topics" }] };
  const definition = app([picker, { type: "text", value: "Question", class: "lead" }, question]);
  const css = ".x-pick > * {\n  border: none;\n  background: transparent;\n  color: rgb(var(--v-theme-on-surface-variant));\n}\n.x-lead > * { color: rgb(var(--v-theme-primary)) }";
  assert.deepEqual(checkStyle(css, { rails: true, controls: controlClasses(definition) }).errors.map((error) => `${error.path}: ${error.message}`), [
    'style (line 1): ".x-pick > *" restyles a button (border, background, color): a control keeps the platform\'s shape, a filled or outlined container (and a select\'s ▾), ' +
      'so people can see it can be tapped. Leave its look to the platform and choose its kind instead: "emphasis" for a button, a select for a choice among many.'
  ]);
  assert.deepEqual(checkStyle(".x-pick > * { margin-top: 8px }", { rails: true, controls: controlClasses(definition) }).errors, [], "where it sits is the app's");
});
