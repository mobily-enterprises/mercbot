import { addsTo, appsOf, fail, fieldsOf, json, pass, recordLists } from "./helpers.mjs";
// A new app from scratch: a table with the right kinds of fields, a list most recently watered first, and a way to add.
export const prompt = "Please make me an app to keep track of watering our house plants: each plant has a name, the date it was last watered and notes. I want a list with the most recently watered first, and a form to add a plant.";
export async function judge(ctx) {
  const { apps, tables } = await appsOf(ctx);
  const table = tables.find((entry) => fieldsOf(entry).some((field) => field.type === "date"));
  if (!table) return fail(`no table with a date field: ${json(tables.map((entry) => entry.key))}`);
  const types = fieldsOf(table).map((field) => field.type);
  if (!types.includes("text")) return fail(`no text field: ${json(types)}`);
  const app = apps.find((entry) => recordLists(entry.definition, table.key).length);
  if (!app) return fail(`no app lists the ${table.key} table`);
  if (app.errors.length) return fail(`the app fails its save check: ${json(app.errors.slice(0, 3))}`);
  const newestFirst = fieldsOf(table).filter((field) => field.type === "date").map((field) => `-${field.key}`);
  const sorts = recordLists(app.definition, table.key).map((list) => list.sort ?? null);
  if (!sorts.some((sort) => newestFirst.includes(sort))) return fail(`no list is sorted by the date, most recent first (${json(newestFirst)}): ${json(sorts)}`);
  if (!addsTo(app.definition, table.key)) return fail("no way to add a plant");
  return pass(app.app.name);
}
