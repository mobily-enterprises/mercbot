import assert from "node:assert/strict";
import test from "node:test";
import { checkApp, checkView } from "../../packages/apps/src/shared/check.js";
import { appGuide } from "../../packages/apps/src/shared/appGuide.js";

// Material 3's canonical layouts and top app bar actions (D-170): a screen's supporting pane and its bar actions are
// parts of its own content. What the save check accepts and refuses, in its words, and what the app guide says.
const field = (id, key, type, options = {}) => ({ id, key, label: key, type, options, obsolete: false });
const tables = [{ id: "t_items", key: "items", label: "Items", obsolete: false, fields: [field("f_name", "name", "text", { required: true }), field("f_unit", "unit", "text")] }];
const edit = { type: "button", label: "Edit", icon: "edit", do: [{ openDialog: "edit" }] };
const remove = { type: "button", label: "Remove this item", confirm: "Remove it?", do: [{ markObsolete: { record: "=data.item" } }] };
const supporting = { type: "supporting", label: "Also", content: [{ type: "text", value: "Running low" }, { type: "list", rows: "=data.all", title: "=row.name", empty: "Nothing running low." }] };
const app = ({ list = [], item = [], publicItem = false } = {}) => ({
  home: "list",
  navigation: { items: [{ screen: "list", label: "List", icon: "check" }] },
  screens: {
    list: { data: { all: { from: "items" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", onOpen: [{ go: { screen: "item", params: { id: "=row.id" } } }], empty: "No items yet." }, ...list] },
    item: {
      params: { id: { type: "string" } },
      title: "=data.item.name",
      parent: "list",
      ...(publicItem ? { public: true } : {}),
      data: { item: { record: "items", id: "=params.id" } },
      content: [{ type: "field", label: "Unit", value: "=data.item.unit" }, { type: "dialog", key: "edit", title: "Edit item", content: [{ type: "text", value: "…" }] }, ...item]
    }
  },
  ...(publicItem ? { public: { home: "item" } } : {})
});
const messages = (definition) => checkApp(definition, tables).map((error) => `${error.path}: ${error.message}`);

test("a screen's supporting pane and its bar actions, in its own content, pass", () => {
  assert.deepEqual(messages(app({ list: [supporting], item: [{ type: "actions", content: [edit, remove] }] })), []);
});

test("a supporting pane or bar actions inside another part are refused, saying where they go", () => {
  assert.deepEqual(messages(app({ list: [{ type: "row", content: [supporting] }], item: [{ type: "row", content: [{ type: "actions", content: [edit] }] }] })), [
    "screens.list.content[1].content[0]: is the screen's supporting pane, beside it on a wide window (under it on a narrower one only with \"narrow\": \"below\"): put it in the screen's own content, not inside another part.",
    "screens.item.content[2].content[0]: is the screen's actions in its top app bar: put it in the screen's own content, not inside another part."
  ]);
});

// A supporting pane that repeats the main list shows only on an expanded window; one that doesn't says so (D-170 amended).
test("a supporting pane says where it goes on a narrower window: below the screen's content, or hidden", () => {
  assert.deepEqual(messages(app({ list: [{ ...supporting, narrow: "below" }] })), []);
  assert.deepEqual(messages(app({ list: [{ ...supporting, narrow: "hidden" }] })), []);
  assert.deepEqual(messages(app({ list: [{ ...supporting, narrow: "under" }] })), [
    'screens.list.content[1].narrow: is where the pane goes on a compact or medium window: "below" the screen\'s content, or "hidden" (the default, for a pane that repeats what the screen shows).'
  ]);
});

test("a second supporting pane, or a second set of bar actions, is refused", () => {
  assert.deepEqual(messages(app({ list: [supporting, structuredClone(supporting)], item: [{ type: "actions", content: [edit] }, { type: "actions", content: [edit] }] })), [
    "screens.list.content[2]: a screen has one supporting pane: put all its secondary content in it.",
    "screens.item.content[3]: a screen has one set of bar actions: put them all in it."
  ]);
});

test("an empty supporting pane, and bar actions with nothing in them, are refused", () => {
  assert.deepEqual(messages(app({ list: [{ type: "supporting", content: [] }], item: [{ type: "actions", content: [] }] })), [
    "screens.list.content[1].content: is the pane's parts, such as a heading and a list.",
    'screens.item.content[2].content: is the bar\'s buttons, e.g. [{ "type": "button", "label": "Edit", "icon": "edit", "do": [{ "openDialog": "edit" }] }].'
  ]);
});

test("a bar action is a button with an icon and a name in words, without emphasis", () => {
  const actions = [{ type: "text", value: "Hi" }, { type: "button", label: "Share", do: [{ notify: "Shared" }] }, { type: "button", label: "=data.item.name", icon: "star", emphasis: "primary", do: [{ notify: "Starred" }] }];
  assert.deepEqual(messages(app({ item: [{ type: "actions", content: actions }] })), [
    "screens.item.content[2].content[0]: the bar's actions are buttons only.",
    "screens.item.content[2].content[1].icon: shows as an icon button in the bar: one of search, edit, back, save, add, open, check, close, person, mail, phone, calendar, week, chart, star, cart, box, shop, tag, kitchen, hourglass, done, unlock, lock, money, clock, place, notes, document, picture, alert, idea.",
    "screens.item.content[2].content[2].label: is the action's name in plain words, 1 to 40 characters, such as \"Edit\": its icon's name and tooltip.",
    "screens.item.content[2].content[2].emphasis: the bar's actions are icon buttons: leave emphasis out (the screen's one main action is its FAB)."
  ]);
});

test("a destructive bar action asks first, and needs no icon: it is in the overflow menu", () => {
  const unasked = { ...remove };
  delete unasked.confirm;
  assert.deepEqual(messages(app({ item: [{ type: "actions", content: [unasked] }] })), [
    "screens.item.content[2].content[0].confirm: puts a record away, so it asks first: give it \"confirm\", such as \"Remove this item?\". It shows in the bar's overflow menu, in red."
  ]);
});

test("a top app bar holds at most six actions", () => {
  const many = Array.from({ length: 7 }, (_, index) => ({ ...edit, label: `Edit ${index + 1}` }));
  assert.deepEqual(messages(app({ item: [{ type: "actions", content: many }] })), [
    "screens.item.content[2].content: a top app bar holds at most 6 actions: two show as icons, the rest in its overflow menu."
  ]);
});

test("a public screen has no supporting pane or bar actions", () => {
  assert.deepEqual(messages(app({ publicItem: true, item: [{ type: "actions", content: [edit] }] })), [
    // The visitor rules this bare public screen lacks are refused as well (appsCheck.test.js).
    'screens.item.data.item: visitors can\'t open records of items: add "get" to public.tables.items.can.',
    'screens.item.title: visitors can\'t read items.name: add "name" to public.tables.items.read.',
    'screens.item.content[0].value: visitors can\'t read items.unit: add "unit" to public.tables.items.read.',
    "screens.item.content[2]: a public screen is shown without the app's bar and panes: put these parts in its own content."
  ]);
});

test("a view has no supporting pane or bar actions", () => {
  const errors = checkView({ data: {}, content: [{ type: "supporting", content: [{ type: "text", value: "Hi" }] }] }, tables);
  assert.deepEqual(errors.map((error) => [error.path, error.message]), [[
    "content[0]",
    '"supporting" isn\'t a known part. Parts: records (a ready-made piece showing a table\'s records), row, grid, text, chip, spacer, field, totals, chart, progress, tabs, input, table, list, cards, gallery, feed, header, focus, notice, board, calendar, timeline.'
  ]]);
});

test("a hand-made back button in the bar is refused as anywhere below the top level", () => {
  const back = { type: "button", label: "Back", icon: "back", do: [{ go: { screen: "list" } }] };
  assert.deepEqual(messages(app({ item: [{ type: "actions", content: [back] }] })), [
    "screens.item.content[2].content[0].do: this button only goes back to \"list\": the platform's back arrow does this: remove the button."
  ]);
});

test("the app guide says what the supporting pane holds and what the bar's actions do", () => {
  const guide = appGuide({ name: "Shop", definition: app({ list: [supporting], item: [{ type: "actions", content: [edit, remove] }] }), tables });
  assert.ok(guide.includes("- the supporting pane Also (beside the screen on a wide window, not shown on a narrower one):\n  - text: Running low\n"), guide);
  const below = appGuide({ name: "Shop", definition: app({ list: [{ ...supporting, narrow: "below" }] }), tables });
  assert.ok(below.includes("- the supporting pane Also (beside the screen on a wide window, under it on a narrower one):\n"), below);
  // Where each is drawn, so the bot can tell a person: the first two as icons, a destructive one in the ⋮ menu.
  assert.ok(guide.includes("- the top bar's actions (on a phone only the first icon stays an icon, the rest in its ⋮ menu):\n  - as an icon, button Edit: opens the dialog edit\n  - in its ⋮ menu, button Remove this item: asks first (Remove it?), then puts away =data.item\n"), guide);
});

// The Builder's skill (building-apps.md) shows a record's bar actions by example; a model copies it as it is written.
test("the bar actions the Builder's skill shows pass the save check as written", async () => {
  const { readFile } = await import("node:fs/promises");
  const skill = await readFile(new URL("../../packages/bots/skills/building-apps.md", import.meta.url), "utf8");
  const line = skill.split("\n").find((each) => each.startsWith("- A record's actions go in its top bar:"));
  const start = line.indexOf('{ "type": "actions"');
  let depth = 0;
  let end = start;
  for (let quoted = false; end < line.length; end += 1) {
    const character = line[end];
    if (quoted) {
      if (character === "\\") end += 1;
      else if (character === '"') quoted = false;
    } else if (character === '"') quoted = true;
    else if (character === "{") depth += 1;
    else if (character === "}" && --depth === 0) break;
  }
  const actions = JSON.parse(line.slice(start, end + 1));
  const definition = app();
  definition.screens.items = { parent: "list", content: [{ type: "text", value: "Items" }] };
  definition.screens.item.content.push(actions);
  assert.deepEqual(messages(definition), []);
});
