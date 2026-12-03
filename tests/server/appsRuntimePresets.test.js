import assert from "node:assert/strict";
import test from "node:test";
import { createRuntime } from "../../packages/apps/src/server/runtime.js";

// A form adding a record, with a preset (a value the app gives every record added there, such as "=today()"): a field
// the form shows starts at its preset and keeps what the person typed there; a field it doesn't show, or one left
// empty, takes the preset; on a public form the app's fixed presets win over anything a visitor sends (D-66).
const meals = {
  id: "t_meals",
  key: "meals",
  label: "Meals",
  obsolete: false,
  titleFieldId: "f_dish",
  fields: [
    { id: "f_dish", key: "dish", label: "Dish", type: "text", options: {}, obsolete: false },
    { id: "f_day", key: "day", label: "Day", type: "date", options: {}, obsolete: false },
    { id: "f_meal", key: "meal", label: "Meal", type: "choice", options: { choices: ["Lunch", "Dinner"] }, obsolete: false }
  ]
};
const addForm = (fields, preset) => ({
  type: "form",
  table: "meals",
  fields,
  buttons: [{ type: "button", label: "Add", do: [{ create: { table: "meals", values: "=form.values", preset } }] }]
});
function runtimeFor(screen) {
  const made = [];
  const runtime = createRuntime({
    apps: { get: async () => ({ app: { id: "a_1", slug: "meals", name: "Meal planner", kind: "app" }, version: { id: "v_1", draft: false }, definition: { home: "week", screens: { week: screen } }, tables: [meals] }) },
    gate: {
      withTransaction: async (ctx, work) => work(null),
      create: async (ctx, tableId, input) => {
        made.push(input);
        return { id: made.length };
      }
    },
    scripts: { functionsFor: async () => [] },
    practices: {}
  });
  return { runtime, made };
}
const ctx = { options: {}, actor: { type: "person", id: "1", name: "Pat" } };
const press = (runtime, values, who = ctx) => runtime.action(who, { slug: "meals", version: "live", screen: "week", path: "content/0/buttons/0/do", values });

test("a field the add form shows keeps the day the person typed, not its preset", async () => {
  const { runtime, made } = runtimeFor({ content: [addForm(["dish", "day", "meal"], { day: "2026-12-03", meal: "Dinner" })] });
  await press(runtime, { dish: "Fish pie", day: "2026-12-11", meal: "Lunch" });
  assert.deepEqual(made, [{ dish: "Fish pie", day: "2026-12-11", meal: "Lunch" }]);
});

test("a field the add form doesn't show takes its preset", async () => {
  const { runtime, made } = runtimeFor({ content: [addForm(["dish"], { day: "2026-12-03", meal: "Dinner" })] });
  await press(runtime, { dish: "Fish pie" });
  assert.deepEqual(made, [{ dish: "Fish pie", day: "2026-12-03", meal: "Dinner" }]);
});

test("a field the add form shows, left empty, takes its preset", async () => {
  const { runtime, made } = runtimeFor({ content: [addForm(["dish", "day", "meal"], { day: "2026-12-03", meal: "Dinner" })] });
  await press(runtime, { dish: "Fish pie", day: null, meal: "" });
  assert.deepEqual(made, [{ dish: "Fish pie", day: "2026-12-03", meal: "Dinner" }]);
});

test("a public form's fixed preset wins over what a visitor sends for it", async () => {
  const { runtime, made } = runtimeFor({ public: true, content: [addForm(["dish", "meal"], { meal: "Dinner" })] });
  await press(runtime, { dish: "Fish pie", meal: "Lunch" }, { options: {}, actor: { type: "visitor", id: "v1" }, visitor: { id: "v1", name: "Val", email: "" } });
  assert.deepEqual(made, [{ dish: "Fish pie", meal: "Dinner" }]);
});
