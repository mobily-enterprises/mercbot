import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A Material 3 list's steps through a screen (D-167): its checkbox ticks and unticks, its open, its trailing button and
// each of its menu's buttons run on the item's row, read again from the table by its id; a row the browser sends whole
// is never taken for a table's row; and a draft's try lists each as something to press. Its subtests are the ordered
// steps of one person's use of one list of two chores, each starting where the one before left them (Bins ticked and
// unticked, Dishes noted, Bins removed, then tried as a draft): a failure is read from the first subtest that fails.

test("a list's checkbox, open, trailing button and menu run their steps on the item's row", async (context) => {
  const home = await appsHome(context, { slug: "apps-list-rows" });
  const { userId, options } = home;
  const { registry, gate, apps, runtime, trial } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "chores", fields: [{ key: "name", type: "text", required: true }, { key: "done", type: "yesno" }, { key: "note", type: "text" }] }, options);
  const dishes = await gate.create(ctx, "chores", { name: "Dishes", done: false });
  const bins = await gate.create(ctx, "chores", { name: "Bins", done: false });
  await apps.createApp(person, { name: "Chores" }, options);
  const definition = {
    home: "list",
    screens: {
      list: {
        data: { all: { from: "chores", sort: "name" } },
        content: [{
          type: "list",
          rows: "=data.all",
          title: "=row.name",
          leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }], undo: [{ update: { record: "=row", set: { done: false } } }] } },
          onOpen: [{ go: { screen: "chore", params: { id: "=row.id" } } }],
          trailing: {
            menu: [
              { label: "Note", icon: "edit", do: [{ update: { record: "=row", set: { note: '="Seen " + row.name' } } }] },
              { label: "Remove", icon: "close", do: [{ markObsolete: { record: "=row" } }, { notify: '="Removed " + row.name' }] }
            ]
          },
          empty: "Nothing here yet."
        }, {
          type: "list",
          rows: "=data.all",
          title: "=row.name",
          trailing: { button: { label: "Say", icon: "mail", do: [{ notify: '="It\'s " + row.name' }] } },
          empty: "Nothing here yet."
        }, {
          type: "chips",
          rows: "=data.all",
          label: "=row.name",
          selected: "=row.done",
          do: [{ update: { record: "=row", set: { note: '="Picked " + row.name' } } }]
        }, { type: "fab", label: "New chore", icon: "add", do: [{ notify: "Add one" }] }]
      },
      chore: { params: { id: { type: "string" } }, title: "=data.chore.name", parent: "list", data: { chore: { record: "chores", id: "=params.id" } }, content: [{ type: "field", label: "Note", value: "=data.chore.note" }] }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, "chores", definition, "v1", options)).errors, []);
  await apps.publish(person, "chores", {}, options);
  const press = (path, row) => runtime.action(ctx, { slug: "chores", version: "live", screen: "list", path, row, params: {}, values: {} });
  const read = async (record) => {
    const table = (await registry.loadTables(options)).find((entry) => entry.key === "chores");
    const stored = await gate.get(ctx, "chores", record.id);
    return Object.fromEntries(["done", "note"].map((key) => [key, stored[table.fields.find((field) => field.key === key).id] ?? null]));
  };

  await context.test("ticking runs the checkbox's do on that row only, and unticking its undo", async () => {
    await press("content/0/leading/checkbox/do", bins.id);
    assert.deepEqual([await read(bins), await read(dishes)], [{ done: true, note: null }, { done: false, note: null }]);
    await press("content/0/leading/checkbox/undo", bins.id);
    assert.deepEqual(await read(bins), { done: false, note: null });
  });

  await context.test("opening an item goes to its screen with the row's id", async () => {
    assert.deepEqual((await press("content/0/onOpen", dishes.id)).effects, [{ go: { screen: "chore", params: { id: String(dishes.id) } } }]);
  });

  await context.test("a trailing button and each menu button run on the row", async () => {
    assert.deepEqual((await press("content/1/trailing/button/do", dishes.id)).effects, [{ notify: "It's Dishes" }]);
    await press("content/0/trailing/menu/0/do", dishes.id);
    assert.deepEqual(await read(dishes), { done: false, note: "Seen Dishes" });
    assert.deepEqual((await press("content/0/trailing/menu/1/do", bins.id)).effects, [{ notify: "Removed Bins" }]);
    assert.deepEqual((await runtime.query(ctx, { slug: "chores", version: "live", screen: "list", query: "all" })).records.map((record) => record.name), ["Dishes"]);
  });

  await context.test("a table-fed list's row sent whole from the browser is refused, and nothing changes", async () => {
    const madeUp = { id: dishes.id, name: "Dishes", done: true, note: "made up" };
    await assert.rejects(press("content/0/leading/checkbox/do", madeUp), { statusCode: 400, code: "apps_form_row_missing", message: "Which row?" });
    await assert.rejects(press("content/0/trailing/menu/0/do", madeUp), { statusCode: 400, code: "apps_form_row_missing" });
    assert.deepEqual(await read(dishes), { done: false, note: "Seen Dishes" });
  });

  await context.test("a chip's tap runs on its row, read again by its id, and a whole row is refused", async () => {
    await press("content/2/do", bins.id);
    assert.deepEqual(await read(bins), { done: false, note: "Picked Bins" });
    await assert.rejects(press("content/2/do", { id: bins.id, name: "Bins", note: "made up" }), { statusCode: 400, code: "apps_form_row_missing" });
    assert.deepEqual(await read(bins), { done: false, note: "Picked Bins" });
  });

  await context.test("a FAB's steps run without a row", async () => {
    assert.deepEqual((await press("content/3/do")).effects, [{ notify: "Add one" }]);
  });

  await context.test("a place that isn't one of the list's steps is no button", async () => {
    await assert.rejects(press("content/0/title", dishes.id), { code: "apps_button_not_found" });
    await assert.rejects(press("content/0/leading/checkbox/checked", dishes.id), { code: "apps_button_not_found" });
  });

  await context.test("trying the draft lists the list's places to press, and presses one on a row", async () => {
    await apps.saveDraft(person, "chores", definition, "v2", options);
    const tried = await trial.tryScreen(ctx, { slug: "chores", screen: "list" });
    const [first] = tried.shown.parts;
    assert.deepEqual(first.presses, [
      { label: "(open an item)", press: "content/0/onOpen" },
      { label: "(tick)", press: "content/0/leading/checkbox/do" },
      { label: "(untick)", press: "content/0/leading/checkbox/undo" },
      { label: "Note", press: "content/0/trailing/menu/0/do" },
      { label: "Remove", press: "content/0/trailing/menu/1/do" }
    ]);
    assert.deepEqual(first.items.map((item) => [item.title, item.checked]), [["Dishes", false]]);
    assert.deepEqual(tried.shown.parts.slice(2), [
      { chips: "all", items: [{ id: String(dishes.id), label: "Dishes", selected: false }], total: 1, presses: [{ label: "(chip)", press: "content/2/do" }] },
      { fab: "New chore", press: "content/3/do" }
    ]);
    assert.deepEqual((await trial.tryScreen(ctx, { slug: "chores", screen: "list", press: "New chore" })).pressed, { button: "New chore", ok: true, saved: [], effects: [{ notify: "Add one" }] });
    const opened = await trial.tryScreen(ctx, { slug: "chores", screen: "list", press: "(open an item)", row: dishes.id });
    assert.deepEqual(opened.shown.screen, "chore");
  });

  // The platform's layouts (D-170): the Builder can't see where the supporting pane and the bar's actions are drawn, so
  // app_try says it, and which of the bar's actions is an icon and which is in its ⋮ menu.
  await context.test("trying the draft describes a screen's supporting pane and its bar's actions, each pressable", async () => {
    const panes = structuredClone(definition);
    panes.screens.list.content.push({ type: "supporting", label: "Done lately", content: [{ type: "text", value: "Done lately" }, { type: "list", rows: "=data.all", title: "=row.name", empty: "Nothing here yet." }] });
    panes.screens.chore.content.push(
      { type: "actions", content: [{ type: "button", label: "Remove", confirm: "Remove this chore?", do: [{ markObsolete: { record: "=data.chore" } }] }, { type: "button", label: "Edit", icon: "edit", do: [{ openDialog: "edit" }] }] },
      { type: "dialog", key: "edit", title: "Edit chore", content: [{ type: "text", value: "Edit" }] }
    );
    assert.deepEqual((await apps.saveDraft(person, "chores", panes, "v3", options)).errors, []);
    const pane = (await trial.tryScreen(ctx, { slug: "chores", screen: "list" })).shown.parts.at(-1);
    assert.deepEqual([pane.supporting, pane.where, pane.parts[0], pane.parts[1].list], ["Done lately", "beside the screen on a wide window, under it on a phone", { text: "Done lately" }, "all"]);
    const chore = await trial.tryScreen(ctx, { slug: "chores", screen: "chore", params: { id: String(dishes.id) } });
    assert.deepEqual(chore.shown.parts.find((part) => part.actions), {
      actions: "in the top bar",
      parts: [{ button: "Edit", press: "content/1/content/1/do", in: "the bar, as an icon" }, { button: "Remove", press: "content/1/content/0/do", in: "the bar's ⋮ menu" }]
    });
    const pressed = await trial.tryScreen(ctx, { slug: "chores", screen: "chore", params: { id: String(dishes.id) }, press: "Edit" });
    assert.deepEqual(pressed.pressed, { button: "Edit", ok: true, saved: [], effects: [{ openDialog: "edit" }] });
  });
});

// A list's Show more (D-170 amended) reads its query a page at a time: 250 records come as 100, 100 and 50, each once,
// in the list's own order, with the whole count, even where many share the sort's value (the database's order is
// stable across pages, by id after the screen's sort).
test("a long list's pages hold every record once, in its order, with the whole count", async (context) => {
  const home = await appsHome(context, { slug: "apps-list-pages" });
  const { userId, options } = home;
  const { registry, gate, apps, runtime } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "things", fields: [{ key: "name", type: "text", required: true }, { key: "aisle", type: "text" }] }, options);
  const AISLES = ["Bakery", "Dairy", "Pantry"];
  // An import takes rows by field id, in one transaction (as appsLists.integration.test.js makes its 250).
  const things = (await registry.loadTables(options)).find((table) => table.key === "things");
  const idOf = Object.fromEntries(things.fields.map((field) => [field.key, field.id]));
  const imported = await gate.importRecords(ctx, "things", Array.from({ length: 250 }, (_, index) => ({ [idOf.name]: `Thing ${String(index + 1).padStart(3, "0")}`, [idOf.aisle]: AISLES[index % 3] })));
  assert.deepEqual(imported, { imported: 250, errors: [] });
  await apps.createApp(person, { name: "Things" }, options);
  const definition = {
    home: "list",
    screens: { list: { data: { all: { from: "things", sort: "aisle" } }, content: [{ type: "list", rows: "=data.all", title: "=row.name", groupBy: "=row.aisle", empty: "Nothing here yet." }] } }
  };
  assert.deepEqual((await apps.saveDraft(person, "things", definition, "v1", options)).errors, []);
  await apps.publish(person, "things", {}, options);
  const page = (number) => runtime.query(ctx, { slug: "things", version: "live", screen: "list", query: "all", page: number });
  const pages = [await page(1), await page(2), await page(3)];
  assert.deepEqual(pages.map((each) => [each.records.length, each.total]), [[100, 250], [100, 250], [50, 250]]);
  const shown = pages.flatMap((each) => each.records);
  assert.equal(new Set(shown.map((record) => String(record.id))).size, 250);
  // Grouped by aisle in the query's order, so each aisle's heading comes once however the pages fall.
  const aisles = shown.map((record) => record.aisle);
  assert.deepEqual(aisles.filter((aisle, index) => aisle !== aisles[index - 1]), AISLES);
});

// A tick that only sets the field its box reads is undone by setting it back (D-173), so every checklist's tick has Undo
// by default; a tick that runs or sets anything else (the day it was done, too) has no Undo of its own and stays as it is.
test("a checkbox without undo steps is unticked by setting back the field its tick set", async (context) => {
  const home = await appsHome(context, { slug: "apps-list-untick" });
  const { userId, options } = home;
  const { registry, gate, apps, runtime } = home.apps;
  const person = { type: "person", id: userId, name: "Pat" };
  const ctx = home.ctx(person);
  await registry.createTable(person, { key: "chores", fields: [{ key: "name", type: "text", required: true }, { key: "done", type: "yesno" }, { key: "done_on", type: "date" }] }, options);
  const bins = await gate.create(ctx, "chores", { name: "Bins", done: false });
  await apps.createApp(person, { name: "Chores" }, options);
  const definition = {
    home: "list",
    screens: {
      list: {
        data: { all: { from: "chores", sort: "name" } },
        content: [
          {
            type: "list", rows: "=data.all", title: "=row.name", empty: "No chores.",
            leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true } } }, { notify: '=row.name + " done"' }] } }
          },
          { type: "list", rows: "=data.all", title: "=row.name", empty: "No chores.", leading: { checkbox: { checked: "=row.done", do: [{ notify: "Seen" }] } } },
          {
            type: "list", rows: "=data.all", title: "=row.name", empty: "No chores.",
            leading: { checkbox: { checked: "=row.done", do: [{ update: { record: "=row", set: { done: true, done_on: "=today()" } } }] } }
          }
        ]
      }
    }
  };
  assert.deepEqual((await apps.saveDraft(person, "chores", definition, "v1", options)).errors, []);
  await apps.publish(person, "chores", {}, options);
  const press = (path) => runtime.action(ctx, { slug: "chores", version: "live", screen: "list", path, row: bins.id, params: {}, values: {} });
  const table = (await registry.loadTables(options)).find((entry) => entry.key === "chores");
  const done = async () => (await gate.get(ctx, "chores", bins.id))[table.fields.find((field) => field.key === "done").id];

  assert.deepEqual((await press("content/0/leading/checkbox/do")).effects, [{ notify: "Bins done" }]);
  assert.equal(await done(), true);
  await press("content/0/leading/checkbox/undo");
  assert.equal(await done(), false);
  await assert.rejects(press("content/1/leading/checkbox/undo"), { code: "apps_button_not_found" });
  await assert.rejects(press("content/2/leading/checkbox/undo"), { code: "apps_button_not_found" });
});
