import assert from "node:assert/strict";
import test from "node:test";
import { __testables, removeFieldFromApp, screenNames } from "../../packages/apps/src/shared/removal.js";

const { withoutCondition } = __testables;

// Removing a field from an app (D-35): exact, by id, and filters only lose their own condition.
const F = "f_status0000000000";
const app = () => ({
  home: "list",
  screens: {
    list: {
      data: {
        open: { from: "t_deals", where: `=${F} != "Lost" && f_amount00000000000 > 100.0`, sort: F },
        byStatus: { from: "t_deals", groupBy: F, sum: "f_amount00000000000" },
        all: { from: "t_deals", where: `=${F} == "Won"` },
        totals: { from: "t_deals", groupBy: "f_owner000000000000", sum: F }
      },
      content: [
        { type: "table", rows: "=data.open", columns: [{ label: "Deal", value: "=row.f_title000000000000" }, { label: "Status", value: `=row.${F}` }], rowActions: [{ type: "button", label: "Win", do: [{ update: { record: "=data.x", set: { [F]: "Won", f_title000000000000: "=row.f_title000000000000" } } }, { notify: `="Won " + row.${F}` }] }] },
        { type: "totals", label: "By status", rows: "=data.byStatus" },
        { type: "chip", value: `=data.x.${F}` },
        { type: "form", record: "=data.x", fields: ["f_title000000000000", F, { field: "f_left00000000000000", showIf: `=form.${F} == "Left"` }] },
        { type: "text", value: "Untouched" }
      ]
    }
  }
});

test("a filter loses only the condition on the removed field", () => {
  assert.equal(withoutCondition(`=${F} != "Lost" && f_amount00000000000 > 100.0`, F), "=f_amount00000000000 > 100.0");
  assert.equal(withoutCondition(`=(a == 1 || ${F} == "x") && b == 2`, F), "=(a == 1 && b == 2)");
  assert.equal(withoutCondition(`=${F} == "Won"`, F), null);
  assert.equal(withoutCondition("=a == 1", F), "=a == 1");
  assert.equal(withoutCondition(`=!(${F} == "x") || a == 1`, F), "=a == 1");
});

test("every use of the field leaves the app; everything else stays", () => {
  const { definition, changes, widened } = removeFieldFromApp(app(), F);
  const screen = definition.screens.list;
  assert.equal(screen.data.open.where, "=f_amount00000000000 > 100.0");
  assert.equal(screen.data.open.sort, undefined);
  assert.equal(screen.data.byStatus, undefined, "a total grouped by it goes");
  assert.equal(screen.data.all.where, undefined, "a filter only on it goes");
  assert.equal(screen.data.totals.sum, undefined, "a measure on it goes; the count stays");
  assert.deepEqual(widened.map((entry) => entry.query), ["open", "all"]);
  const [table, ...rest] = screen.content;
  assert.deepEqual(table.columns.map((column) => column.label), ["Deal"]);
  assert.deepEqual(table.rowActions[0].do, [{ update: { record: "=data.x", set: { f_title000000000000: "=row.f_title000000000000" } } }]);
  assert.deepEqual(rest.map((node) => node.type), ["form", "text"], "the totals part and the chip go");
  assert.deepEqual(rest[0].fields, ["f_title000000000000"]);
  assert.ok(!JSON.stringify(definition).includes(F), "no trace of the field");
  assert.deepEqual(changes.map((change) => [change.kind, change.label]), [
    ["filter", "open"], ["sort", "open"], ["totals", "byStatus"], ["filter", "all"], ["total", "totals"], ["column", "Status"],
    ["part", "totals at content/1"], ["part", "chip at content/2"], ["form field", ""], ["form field", "f_left00000000000000"]
  ], "each change named, the field itself in a form unnamed");
  assert.equal(changes.every((change) => change.screen === "list"), true);
});

test("a chart goes with the totals query it draws", () => {
  const definition = {
    home: "sales",
    screens: {
      sales: {
        data: { byStage: { from: "t_deals", groupBy: "f_stage" }, byOwner: { from: "t_deals", groupBy: "f_owner" } },
        content: [{ type: "chart", kind: "pie", rows: "=data.byStage" }, { type: "chart", kind: "bar", rows: "=data.byOwner" }]
      }
    }
  };
  const { definition: out, changes } = removeFieldFromApp(definition, "f_stage");
  assert.deepEqual(Object.keys(out.screens.sales.data), ["byOwner"]);
  assert.deepEqual(out.screens.sales.content.map((node) => node.rows), ["=data.byOwner"]);
  assert.deepEqual(changes.map((change) => change.kind), ["totals", "part"]);
});

test("visitor access lists lose the field; an owner or rows formula that used it stays, and reaches nothing", () => {
  const definition = {
    home: "mine",
    screens: { mine: { public: true, content: [{ type: "text", value: "Hi" }] } },
    public: {
      home: "mine",
      tables: {
        t_deals: { can: ["list", "update"], rows: "own", owner: "f_owner", read: ["f_title", "f_owner"], write: ["f_title"] },
        t_rooms: { can: ["list"], rows: "=f_owner == true", read: ["f_name"] }
      }
    }
  };
  const { definition: out } = removeFieldFromApp(definition, "f_owner");
  assert.deepEqual(out.public.tables.t_deals, { can: ["list", "update"], rows: "own", owner: "f_owner", read: ["f_title"], write: ["f_title"] });
  assert.deepEqual(out.public.tables.t_rooms, definition.public.tables.t_rooms);
});

// What removing a field changes is told by screen as people know them (AP-2): the navigation's label, else the screen's
// own title when it's plain words, else its key as words; never a formula.
test("a screen is named by its navigation label, its plain title, or its key as words", () => {
  const definition = {
    navigation: { items: [{ screen: "list", label: "Deals" }] },
    screens: { list: { title: "All deals" }, settings_page: { title: "Pipeline settings" }, deal_page: { title: "=data.deal.title" } }
  };
  assert.deepEqual(screenNames(definition), { list: "Deals", settings_page: "Pipeline settings", deal_page: "Deal page" });
});

// Every use leaves the app (Program apps.md: "a new version without it"), wherever a part keeps it: a list's tick, its
// row's button and its open, a board card's click, cards' open, what a form sends and a record page's fields, Edit and
// actions. Steps lose the field as a button's do does; a part whose own formula still reads it goes, named.
test("a field a list's tick or button, an open, a card's click, a form's send or a record page uses leaves the app too", () => {
  const D = "f_done0000000000000";
  const set = (value) => ({ update: { record: "=row", set: { [D]: value } } });
  const definition = {
    home: "list",
    screens: {
      list: {
        data: { all: { from: "t_items" } },
        content: [
          { type: "list", rows: "=data.all", title: "=row.f_name", empty: "Nothing.", leading: { checkbox: { checked: `=row.${D}`, do: [set(true)] } } },
          {
            type: "list", rows: "=data.all", title: "=row.f_name", empty: "Nothing.",
            trailing: { button: { label: "Done", do: [{ update: { record: "=row", set: { [D]: true, f_name: "=row.f_name" } } }, { notify: "Done." }] } },
            onOpen: [set(false), { go: { screen: "item", params: { id: "=row.id" } } }]
          },
          { type: "board", rows: "=data.all", groupBy: "f_stage", title: "=row.f_name", onClick: [{ update: { record: "=row", set: { f_name: "=row.f_name" } } }, { notify: `="Moved " + row.${D}` }] },
          { type: "cards", rows: "=data.all", title: "=row.f_name", empty: "Nothing.", onOpen: [{ notify: `=row.${D}` }, { go: { screen: "item", params: { id: "=row.id" } } }] },
          {
            type: "form", table: "t_items", fields: ["f_name", D],
            buttons: [{ type: "button", label: "Add", do: [{ create: { table: "t_items", values: "=form.values" } }] }],
            onSubmit: [{ email: { to: "=record.f_email", subject: "Thanks", text: `=record.${D}` } }, { notify: { to: "owners", text: "=record.f_name" } }]
          }
        ]
      },
      item: {
        params: { id: { type: "string" } },
        content: [{ type: "record", from: "t_items", name: "item", fields: ["f_name", D], edit: ["f_name", D], actions: [{ label: "Done", icon: "done", do: [set(true), { notify: "Done." }] }] }]
      }
    }
  };
  const { definition: out, changes } = removeFieldFromApp(definition, D);
  assert.ok(!JSON.stringify(out).includes(D), JSON.stringify(out));
  const [ticked, kept, board, cards, form] = out.screens.list.content;
  assert.deepEqual(out.screens.list.content.map((node) => node.type), ["list", "list", "board", "cards", "form"], "the list ticked by it stays");
  assert.deepEqual(ticked, { type: "list", rows: "=data.all", title: "=row.f_name", empty: "Nothing." }, "only its tick goes");
  assert.deepEqual(kept.trailing.button.do, [{ update: { record: "=row", set: { f_name: "=row.f_name" } } }, { notify: "Done." }]);
  assert.deepEqual(kept.onOpen, [{ update: { record: "=row", set: {} } }, { go: { screen: "item", params: { id: "=row.id" } } }]);
  assert.deepEqual(board.onClick, [{ update: { record: "=row", set: { f_name: "=row.f_name" } } }]);
  assert.deepEqual(cards.onOpen, [{ go: { screen: "item", params: { id: "=row.id" } } }]);
  assert.deepEqual([form.fields, form.onSubmit], [["f_name"], [{ notify: { to: "owners", text: "=record.f_name" } }]]);
  const [page] = out.screens.item.content;
  assert.deepEqual([page.fields, page.edit, page.actions[0].do], [["f_name"], ["f_name"], [{ update: { record: "=row", set: {} } }, { notify: "Done." }]]);
  assert.deepEqual(changes.map((change) => [change.screen, change.kind, change.label]), [
    ["list", "tick", "list at content/0"], ["list", "form field", ""], ["list", "send", "email"],
    ["item", "form field", ""], ["item", "form field", ""]
  ]);
});

// A list's tick whose state reads the removed field goes, and only it (D-35, amended 2026-12-12): the list's rows, lines,
// open and button stay, as a column goes and its table stays. Its steps were already cleaned like any other.
test("a list whose tick reads the removed field keeps its rows and loses only the tick", () => {
  const D = "f_done0000000000000";
  const list = {
    type: "list", rows: "=data.all", title: "=row.f_name", supporting: "=row.f_note", empty: "Nothing yet.",
    leading: { checkbox: { checked: `=row.${D}`, do: [{ update: { record: "=row", set: { [D]: true } } }], undo: [{ update: { record: "=row", set: { [D]: false } } }] } },
    trailing: { button: { label: "Open", do: [{ go: { screen: "item", params: { id: "=row.id" } } }] } }
  };
  const definition = { home: "list", screens: { list: { data: { all: { from: "t_items" } }, content: [list, { type: "text", value: "Untouched" }] } } };
  const { definition: out, changes, widened } = removeFieldFromApp(definition, D);
  const { leading: _tick, ...rest } = list;
  assert.deepEqual(out.screens.list.content, [rest, { type: "text", value: "Untouched" }]);
  assert.deepEqual(changes, [{ screen: "list", kind: "tick", label: "list at content/0" }]);
  assert.deepEqual(widened, []);
});

// A list's switch whose state reads the removed field goes, and only it, as a tick does: the list's rows stay, ending in
// nothing (or a chevron) where the switch was.
test("a list whose switch reads the removed field keeps its rows and loses only the switch", () => {
  const O = "f_on00000000000000000";
  const flip = [{ update: { record: "=row", set: { [O]: `=row.${O} != true` } } }];
  const list = { type: "list", rows: "=data.all", title: "=row.f_name", empty: "Nothing yet.", trailing: { switch: { label: "Email", checked: `=row.${O}`, do: flip, undo: flip } } };
  const definition = { home: "list", screens: { list: { data: { all: { from: "t_items" } }, content: [list] } } };
  const { definition: out, changes } = removeFieldFromApp(definition, O);
  const { trailing: _switch, ...rest } = list;
  assert.deepEqual({ content: out.screens.list.content, changes }, { content: [rest], changes: [{ screen: "list", kind: "switch", label: "list at content/0" }] });
});

// A create step presetting the removed field loses only that preset, as a create's values and an update's set lose it:
// the step stays, so its button still adds what it adds.
test("removing a field a create step presets keeps the step", () => {
  const button = { type: "button", label: "Add", do: [{ create: { table: "t_1", values: "=form.values", preset: { f_a: "New", f_b: "x" } } }, { notify: "Added." }] };
  const definition = { home: "main", screens: { main: { content: [button] } } };
  const { definition: out } = removeFieldFromApp(definition, "f_a");
  assert.deepEqual(out.screens.main.content[0].do, [{ create: { table: "t_1", values: "=form.values", preset: { f_b: "x" } } }, { notify: "Added." }]);
});
