import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A Material 3 list's steps through a screen (D-167): its checkbox ticks and unticks, its open, its trailing button and
// each of its menu's buttons run on the item's row, read again from the table by its id; a row the browser sends whole
// is never taken for a table's row; and a draft's try lists each as something to press.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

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
          }
        }, {
          type: "list",
          rows: "=data.all",
          title: "=row.name",
          trailing: { button: { label: "Say", icon: "mail", do: [{ notify: '="It\'s " + row.name' }] } }
        }]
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
    const opened = await trial.tryScreen(ctx, { slug: "chores", screen: "list", press: "(open an item)", row: dishes.id });
    assert.deepEqual(opened.shown.screen, "chore");
  });
});
