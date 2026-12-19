import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { day, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Meal planner, remade on the ready-made pieces: an app made from the old template (a week calendar and a table of every
// meal) takes the new version with Has updates and keeps every meal and what's on the shopping list exactly as they
// were, each in its place: this week's meals by day, every meal on the calendar, and a meal's page with what it needs.
const BEFORE = await templateBefore("mealPlannerTemplateBefore.json");

test("an app on the old Meal planner takes the new one and keeps every meal and what it needs", async (context) => {
  const { home, ctx, takeUpdate, records, query } = await oldTemplateApp(context, { key: "meal_planner", slug: "meals-update", before: BEFORE });
  const { gate } = home.apps;
  const tacos = await gate.create(ctx, "meals", { dish: "Chicken tacos", day: day(1), meal: "Dinner", cook: "Mum", recipe: "https://example.com/tacos" });
  await gate.create(ctx, "meals", { dish: "Porridge", day: day(0), meal: "Breakfast" });
  await gate.create(ctx, "meals", { dish: "Old roast", day: day(-20), meal: "Dinner" });
  const shells = await gate.create(ctx, "shopping_items", { name: "Taco shells", section: "Pantry", usual_amount: 1 });
  await gate.create(ctx, "shopping_wants", { name: "Taco shells", item: shells.id, section: "Pantry", added: day(-1), amount: 1, unit: "pack", meal: tacos.id, done: false, removed: false });
  const before = await records(["meals", "shopping_wants"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  assert.deepEqual(await records(["meals", "shopping_wants"]), before, "every meal and want exactly as it was");
  const shown = async (screen, name, params) => (await query(screen, name, params)).map((row) => row.dish ?? row.name);
  assert.deepEqual(await shown("week", "meals_shown"), ["Porridge", "Chicken tacos"]);
  assert.deepEqual((await shown("calendar", "meals_shown")).sort(), ["Chicken tacos", "Old roast", "Porridge"]);
  assert.deepEqual(await shown("meal", "needs", { id: String(tacos.id) }), ["Taco shells"]);
  assert.deepEqual(await shown("shopping", "toGet"), ["Taco shells"]);
});

// This week's Add a meal (TF-1): the form starts the day at today and the meal at Dinner, and a meal planned for another
// day and meal is added on the day and meal the person chose, never moved to tonight's dinner.
test("a meal added from This week for another day and meal keeps the day and meal typed", async (context) => {
  const { apps: capability, ctx: ctxOf, options, userId } = await appsHome(context, { slug: "meals-add" });
  const { apps, runtime } = capability;
  const ctx = ctxOf({ type: "person", id: userId, name: "Pat" });
  const installed = await capability.installTemplate(ctx, "meal_planner");
  assert.deepEqual(installed.errors, []);
  await apps.publish(ctx.actor, installed.app.slug, {}, options);
  const friday = day(4);
  const added = await runtime.action(ctx, { slug: installed.app.slug, screen: "week", path: "content/2/content/0/buttons/0/do", values: { dish: "Fish pie", day: friday, meal: "Lunch" } });
  assert.deepEqual(added.effects.at(-1), { notify: "Added." });
  const [pie] = (await runtime.query(ctx, { slug: installed.app.slug, screen: "calendar", query: "meals_shown" })).records.filter((meal) => meal.dish === "Fish pie");
  assert.deepEqual([pie.day, pie.meal], [friday, "Lunch"]);
});

/** A new home whose person installed Meal planner and published it, with Eggs on the list (2 boxes) for an omelette. */
async function eggsOnTheList(context, slug) {
  const { apps: capability, ctx: ctxOf, options, userId } = await appsHome(context, { slug });
  const ctx = ctxOf({ type: "person", id: userId, name: "Pat" });
  const installed = await capability.installTemplate(ctx, "meal_planner");
  assert.deepEqual(installed.errors, []);
  await capability.apps.publish(ctx.actor, installed.app.slug, {}, options);
  const { gate, runtime } = capability;
  const omelette = await gate.create(ctx, "meals", { dish: "Omelette", day: day(0), meal: "Dinner" });
  const eggs = await gate.create(ctx, "shopping_items", { name: "Eggs" });
  const want = await gate.create(ctx, "shopping_wants", { name: "Eggs", item: eggs.id, amount: 2, unit: "box", meal: omelette.id, done: false, removed: false });
  const at = (screen, params = {}) => ({ slug: installed.app.slug, version: "live", screen, params });
  return {
    want,
    omelette,
    press: (screen, path, more = {}) => runtime.action(ctx, { ...at(screen, more.params), path, ...more }),
    toGet: async () => (await runtime.query(ctx, { ...at("shopping"), query: "toGet" })).records.map((row) => [row.name, row.amount]),
    needs: async () => (await runtime.query(ctx, { ...at("meal", { id: String(omelette.id) }), query: "needs" })).records.map((row) => row.name),
    needed: async () => (await runtime.query(ctx, { ...at("meal", { id: String(omelette.id) }), query: "needs" })).records.map((row) => [row.name, row.amount, row.unit])
  };
}

// A weight typed before a name on a meal's page (the person's "500g mince", 19 Dec) is how much, in grams: the thing
// goes on the shopping list as Mince with 500 g, never as an item named "500g mince".
test("a weight typed for a meal puts the thing on the list with the weight as its amount", async (context) => {
  const { omelette, press, needed } = await eggsOnTheList(context, "meals-weight");
  const params = { id: String(omelette.id) };
  const added = await press("meal", "content/6/onEnter", { typed: "500g mince", params });
  assert.deepEqual(added.effects, [{ notify: "Added Mince (500 g), new to your items: say where to buy it in Shopping." }]);
  assert.deepEqual(await needed(), [["Eggs", 2, "box"], ["Mince", 500, "g"]]);
});

// add_to_list on a thing already on the list: a typed amount replaces the one it had, and says so.
test("typing an amount for a thing already on the shopping list changes its amount", async (context) => {
  const { press, toGet } = await eggsOnTheList(context, "meals-amount");
  assert.deepEqual((await press("shopping", "content/0/onEnter", { typed: "3 eggs" })).effects, [{ notify: "Eggs is on the list: now 3." }]);
  assert.deepEqual(await toGet(), [["Eggs", 3]]);
});

// A swipe takes a thing off; its Undo (the snackbar's, on the record by its id, as the thing has left the list) puts it
// back, on Shopping and on the meal's page alike.
test("a thing swiped off the shopping list comes back with Undo", async (context) => {
  const { want, press, toGet } = await eggsOnTheList(context, "meals-swipe");
  await press("shopping", "content/1/swipe/do", { row: want.id });
  assert.deepEqual(await toGet(), []);
  await press("shopping", "content/1/swipe/undo", { row: want.id });
  assert.deepEqual(await toGet(), [["Eggs", 2]]);
});

test("a thing swiped off a meal's page comes back with Undo", async (context) => {
  const { want, omelette, press, needs } = await eggsOnTheList(context, "meals-meal-swipe");
  const params = { id: String(omelette.id) };
  await press("meal", "content/7/swipe/do", { row: want.id, params });
  assert.deepEqual(await needs(), []);
  await press("meal", "content/7/swipe/undo", { row: want.id, params });
  assert.deepEqual(await needs(), ["Eggs"]);
});
