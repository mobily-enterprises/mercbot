import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";
import { cleanupStack } from "../support/cleanupStack.mjs";

// A row's swipe and its Undo, and a quick-add box's Enter (D-165): the server runs exactly those steps, with the swiped
// row and what was typed.
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

const definition = {
  home: "list",
  screens: {
    list: {
      data: { wants: { from: "items", where: "=done == false", sort: "name" }, known: { from: "items" } },
      content: [
        { type: "input", label: "Add an item", onEnter: [{ create: { table: "items", values: { name: "=input.value" } } }, { notify: '="Added " + input.value' }], suggest: "=data.known" },
        {
          type: "list",
          rows: "=data.wants",
          title: "=row.name",
          groupBy: "=row.aisle",
          swipe: {
            label: "Remove",
            do: [{ update: { record: "=row", set: { done: true } } }, { notify: '="Removed " + row.name' }],
            undo: [{ update: { record: "=row", set: { done: false } } }]
          },
          empty: "Nothing here yet."
        }
      ]
    }
  }
};

async function setUp(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "apps-quick", knex });
  const { registry, gate, apps, practices } = appsParts(home);
  const runtime = createRuntime({ apps, gate, practices, scripts: { functionsFor: async () => null } });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = { options: home.options, actor: person };
  await registry.createTable(person, { key: "items", fields: [{ key: "name", type: "text", required: true }, { key: "aisle", type: "text" }, { key: "done", type: "yesno" }] }, home.options);
  await apps.createApp(person, { name: "Groceries" }, home.options);
  assert.deepEqual((await apps.saveDraft(person, "groceries", definition, "v1", home.options)).errors, []);
  await apps.publish(person, "groceries", {}, home.options);
  const milk = await gate.create({ ...ctx, via: {} }, "items", { name: "Milk", aisle: "Dairy", done: false });
  await gate.create({ ...ctx, via: {} }, "items", { name: "Bread", aisle: "Bakery", done: false });
  const wanted = async () => (await runtime.query(ctx, { slug: "groceries", screen: "list", query: "wants" })).records.map((record) => record.name);
  return { runtime, ctx, milk, wanted };
}

test("a swipe runs its steps on the swiped row", async (context) => {
  const { runtime, ctx, milk, wanted } = await setUp(context);
  const result = await runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/1/swipe/do", row: milk.id });
  assert.deepEqual(result.effects, [{ notify: "Removed Milk" }]);
  assert.deepEqual(await wanted(), ["Bread"]);
});

test("Undo runs the swipe's undo steps on the same row", async (context) => {
  const { runtime, ctx, milk, wanted } = await setUp(context);
  await runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/1/swipe/do", row: milk.id });
  const undone = await runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/1/swipe/undo", row: milk.id });
  assert.deepEqual(undone.effects, []);
  assert.deepEqual(await wanted(), ["Bread", "Milk"]);
});

test("a swipe without its row is refused", async (context) => {
  const { runtime, ctx } = await setUp(context);
  await assert.rejects(runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/1/swipe/do" }), /Which row\?/u);
});

test("only a swipe's undo runs as Undo", async (context) => {
  const { runtime, ctx, milk } = await setUp(context);
  await assert.rejects(runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/1/swipe/label", row: milk.id }), /That isn't a button of this screen\./u);
  await assert.rejects(runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/0/undo" }), /That isn't a button of this screen\./u);
});

test("a quick-add box's Enter adds what was typed, trimmed", async (context) => {
  const { runtime, ctx, wanted } = await setUp(context);
  const result = await runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/0/onEnter", typed: "  Eggs " });
  assert.deepEqual(result.effects, [{ notify: "Added Eggs" }]);
  assert.deepEqual(await wanted(), ["Bread", "Eggs", "Milk"]);
});

test("a quick-add box's Enter takes at most 500 characters of what was typed", async (context) => {
  const { runtime, ctx, wanted } = await setUp(context);
  const result = await runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/0/onEnter", typed: ` ${"y".repeat(600)}` });
  assert.deepEqual(result.effects, [{ notify: `Added ${"y".repeat(500)}` }]);
  assert.deepEqual(await wanted(), ["Bread", "Milk", "y".repeat(500)]);
});

test("a quick-add box's Enter with nothing typed is refused", async (context) => {
  const { runtime, ctx } = await setUp(context);
  await assert.rejects(runtime.action(ctx, { slug: "groceries", screen: "list", path: "content/0/onEnter", typed: "   " }), /Type something to add first\./u);
});

test("a quick-add box's suggestions are its list searched on the server", async (context) => {
  const { runtime, ctx } = await setUp(context);
  const found = await runtime.query(ctx, { slug: "groceries", screen: "list", query: "known", search: "mil" });
  assert.deepEqual(found.records.map((record) => record.name), ["Milk"]);
});
