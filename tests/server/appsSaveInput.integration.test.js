import assert from "node:assert/strict";
import test from "node:test";
import { appsHome, appsParts } from "../support/appsHome.mjs";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A box that saves one stored value (an input's `onSave`): the server runs its steps with what was typed as the box's
// kind reads it, a number in a number box and cents in a money box (typed in units), and refuses what isn't a number.

const definition = {
  home: "item",
  screens: {
    item: {
      params: { id: { type: "string" } },
      data: { item: { record: "items", id: "=params.id" }, all: { from: "items" } },
      content: [
        { type: "input", label: "Left", inputType: "number", suffix: "%", value: "=data.item.left", onSave: [{ update: { record: "=data.item", set: { left: "=input.value" } } }] },
        { type: "input", label: "Price", inputType: "money", value: "=data.item.price", onSave: [{ update: { record: "=data.item", set: { price: "=input.value" } } }] }
      ]
    }
  }
};

async function setUp(context) {
  const home = await appsHome(context, { slug: "apps-save-input" });
  const { registry, gate, apps, practices } = appsParts(home);
  const runtime = createRuntime({ apps, gate, practices, scripts: { functionsFor: async () => null } });
  const person = { type: "person", id: home.userId, name: "Pat" };
  const ctx = { options: home.options, actor: person };
  await registry.createTable(person, { key: "items", fields: [{ key: "name", type: "text", required: true }, { key: "left", type: "number" }, { key: "price", type: "money" }] }, home.options);
  await apps.createApp(person, { name: "Pantry" }, home.options);
  assert.deepEqual((await apps.saveDraft(person, "pantry", definition, "v1", home.options)).errors, []);
  await apps.publish(person, "pantry", {}, home.options);
  const oil = await gate.create({ ...ctx, via: {} }, "items", { name: "Oil", left: 80, price: 450 });
  const save = (path, typed) => runtime.action(ctx, { slug: "pantry", screen: "item", params: { id: oil.id }, path, typed });
  const stored = async () => {
    const [record] = (await runtime.query(ctx, { slug: "pantry", screen: "item", params: { id: oil.id }, query: "all" })).records;
    return { left: record.left, price: record.price };
  };
  return { save, stored };
}

test("a number box saves what was typed as a number", async (context) => {
  const { save, stored } = await setUp(context);
  await save("content/0/onSave", " 30 ");
  assert.deepEqual(await stored(), { left: 30, price: 450 });
});

test("a money box saves what was typed in units as cents", async (context) => {
  const { save, stored } = await setUp(context);
  await save("content/1/onSave", "4.99");
  assert.deepEqual(await stored(), { left: 80, price: 499 });
});

test("a number box refuses what isn't a number, and nothing changes", async (context) => {
  const { save, stored } = await setUp(context);
  await assert.rejects(save("content/0/onSave", "lots"), { code: "apps_input_not_number", message: "Type a number." });
  assert.deepEqual(await stored(), { left: 80, price: 450 });
});
