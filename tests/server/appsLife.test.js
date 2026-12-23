import assert from "node:assert/strict";
import test from "node:test";
import { checkApp } from "../../packages/apps/src/shared/check.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";
import { field } from "../support/appFields.mjs";

// A list item's life indicator (D-171): `life: { used, label }` draws a small leading ring whose colour runs from green
// through amber to the scheme's error red as `used` (0 to 1) grows, always with its words, so colour is never the only
// cue; and a trailing button that can be undone (`undo`, with the snackbar's Undo) and shows only on the rows its
// `showIf` keeps. The save check takes both as written and refuses each misuse in words.
const tables = [{ id: "t_food", key: "food", label: "Food", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_used", "used", "number"), field("f_open", "open", "yesno")] }];
const app = (list, data = { food: { from: "food" } }) => ({
  home: "kitchen",
  navigation: { items: [{ screen: "kitchen", label: "Kitchen", icon: "kitchen" }] },
  screens: { kitchen: { data, content: [list] } }
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);
const list = (extra) => ({ type: "list", rows: "=data.food", title: "=row.name", empty: "Nothing in the kitchen.", ...extra });
const life = { used: "=row.used", label: '=row.used >= 1.0 ? "Use today" : "Fine"' };

test("a list's item takes a life indicator: how much of its life is used, its days left, and its words", () => {
  assert.deepEqual(messages(app(list({ life }))), []);
  assert.deepEqual(messages(app(list({ life: { ...life, days: "=row.used * 10.0" } }))), []);
  // A script's rows, as the Kitchen's are.
  assert.deepEqual(messages(app(list({ rows: "=data.things", life: { used: "=row.used", label: "=row.life" } }), { things: { script: "kitchen" } })), []);
});

test("a life indicator needs both its formulas, nothing else, and the leading slot to itself", () => {
  assert.deepEqual(messages(app(list({ life: { used: "=row.used" } }))), [
    'screens.kitchen.content[0].life.label: is the words beside the indicator, always shown so colour is never the only cue: a formula of the row such as "=row.life", or words.'
  ]);
  assert.deepEqual(messages(app(list({ life: { ...life, used: "0.5", colour: "red" } }))), [
    'screens.kitchen.content[0].life.used: is a formula of the row giving the share of its life used, from 0 (fresh) to 1 (all of it), which its arc shows, such as "=row.used".',
    "screens.kitchen.content[0].life.colour: a life indicator has only used, days and label: its colours are the platform's, from its days left."
  ]);
  assert.deepEqual(messages(app(list({ life, leading: { icon: "box" } }))), [
    "screens.kitchen.content[0].life: a life indicator is the item's leading part: leave leading out."
  ]);
});

// Its colour follows the days left, as its words do (D-171 amended): a formula of the row, 0 its last day, negative past it.
test("a life indicator's days are a formula of the row giving whole days left", () => {
  assert.deepEqual(messages(app(list({ life: { ...life, days: 3 } }))), [
    'screens.kitchen.content[0].life.days: is a formula of the row giving the whole days it has left, 0 on its last day and below 0 once past it, such as "=row.left": its colour follows them, as its words do.'
  ]);
  assert.deepEqual(messages(app(list({ life: { ...life, days: "=row.name" } }))), [
    "screens.kitchen.content[0].life.days: must be a number, but this formula gives string."
  ]);
});

test("a trailing button can be undone, and shows only on the rows its showIf keeps", () => {
  const button = { label: "Opened", icon: "hourglass", showIf: "=!row.open", do: [{ update: { record: "=row", set: { open: true } } }], undo: [{ update: { record: "=row", set: { open: false } } }] };
  assert.deepEqual(messages(app(list({ life, trailing: { button } }))), []);
  assert.deepEqual(messages(app(list({ trailing: { button: { ...button, showIf: "=row.name", undo: [] } } }))), [
    "screens.kitchen.content[0].trailing.button.undo: needs at least one step, run on the item's row, undoing it.",
    "screens.kitchen.content[0].trailing.button.showIf: must be bool, but this formula gives string."
  ]);
  // A menu's buttons stay label, icon and do.
  assert.deepEqual(messages(app(list({ trailing: { menu: [{ label: "Opened", do: button.do, undo: button.undo }] } }))), [
    "screens.kitchen.content[0].trailing.menu[0].undo: a button in an item's menu has only label, icon, do, confirm and showIf."
  ]);
});

test("the parts' icons include a kitchen, an hourglass, a done and an unlock", () => {
  assert.deepEqual(messages(app(list({ leading: { icon: "kitchen" }, trailing: { button: { label: "Opened", icon: "hourglass", do: [{ notify: "Opened" }] } } }))), []);
  assert.deepEqual(messages(app(list({ trailing: { button: { label: "Opened", icon: "unlock", do: [{ notify: "Opened" }] } }, swipe: { label: "Used up", icon: "done", do: [{ notify: "Used up" }] } }))), []);
});

// An action's icon never means something else in the app (Material 3): a tick that is also the List's destination reads
// as "go to List" (D-171 amended).
test("an action's icon equal to a navigation item's is refused, saying which and what to do", () => {
  const nav = (definition) => ({ ...definition, navigation: { items: [{ screen: "kitchen", label: "Kitchen", icon: "kitchen" }, { screen: "list", label: "List", icon: "check" }] }, screens: { ...definition.screens, list: { content: [{ type: "text", value: "List" }] } } });
  const swiped = nav(app(list({ swipe: { label: "Used up", icon: "check", do: [{ notify: "Used up" }] }, trailing: { menu: [{ label: "Tick", icon: "check", do: [{ notify: "Hi" }] }] } })));
  swiped.screens.kitchen.content.push({ type: "fab", label: "Add", icon: "check", do: [{ notify: "Added" }] }, { type: "button", label: "Done", icon: "done", do: [{ notify: "Done" }] });
  assert.deepEqual(messages(swiped), [
    'screens.kitchen.content[0].swipe.icon: "check" is the navigation\'s icon for List, so here it would read as going there: give this action an icon of its own, such as "done".',
    'screens.kitchen.content[0].trailing.menu[0].icon: "check" is the navigation\'s icon for List, so here it would read as going there: give this action an icon of its own, such as "done".',
    'screens.kitchen.content[1].icon: "check" is the navigation\'s icon for List, so here it would read as going there: give this action an icon of its own, such as "done".'
  ]);
});

// There it means the same: a button going to that destination, or one on the destination's own screen.
test("an action keeps a destination's icon when it goes there, or is on its screen", () => {
  const definition = app(list({ trailing: { button: { label: "To the list", icon: "check", do: [{ go: { screen: "list" } }] } } }));
  definition.navigation.items.push({ screen: "list", label: "List", icon: "check" });
  definition.screens.list = { content: [{ type: "button", label: "Tick all", icon: "check", do: [{ notify: "Ticked" }] }] };
  assert.deepEqual(messages(definition), []);
});

/** The lines of a guide from `first` on, as many as `lines` holds: the block one part contributes, in order. */
const blockOf = (guide, lines) => {
  const all = guide.split("\n");
  const at = all.indexOf(lines[0]);
  return all.slice(at, at + lines.length);
};

test("the app guide says what an item's indicator shows and that its button can be undone", () => {
  const button = { label: "Opened", icon: "hourglass", showIf: "=!row.open", do: [{ notify: "Opened" }], undo: [{ notify: "Not opened" }] };
  const guide = appGuide({ name: "Kitchen", definition: app(list({ life, trailing: { button } })), tables });
  const item = [
    "- list of =data.food, each item =row.name, a page at a time with Show more at its end",
    '  - its life indicator: =row.used of its life used (its arc), coloured by the share of its life used (green under half, amber from half, red from three quarters, a red disc once all of it is used), with its words =row.used >= 1.0 ? "Use today" : "Fine"',
    "  - on each item, button Opened: says Opened (shown when =!row.open); its Undo says Not opened",
    ""
  ];
  assert.deepEqual(blockOf(guide, item), item, guide);
  const daysGuide = appGuide({ name: "Kitchen", definition: app(list({ life: { ...life, days: "=row.used * 10.0" } })), tables });
  const days = [
    "- list of =data.food, each item =row.name, a page at a time with Show more at its end",
    '  - its life indicator: =row.used of its life used (its arc), coloured by its days left =row.used * 10.0 (green, amber from 3 days, red on the last 2, a red disc past it), with its words =row.used >= 1.0 ? "Use today" : "Fine"',
    ""
  ];
  assert.deepEqual(blockOf(daysGuide, days), days, daysGuide);
});
