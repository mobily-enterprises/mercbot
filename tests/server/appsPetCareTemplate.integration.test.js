import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";
import { asOwner, day, holdToday, oldTemplateApp, templateBefore } from "../support/templateTests.mjs";

// Pet care, remade on the ready-made pieces: an app made from the old template (pets in a table, care in a table and a
// calendar) takes the new version with Has updates and keeps every record exactly as it was, each now in the right
// place: its pets in their list, what's overdue or due in the next six weeks as reminders, the last two months' care
// under Recent care, and on a pet's page its reminders, its care log, newest first, and its weigh-ins for the chart.
const BEFORE = await templateBefore("petCareTemplateBefore.json");

test("an app on the old Pet care takes the new one and keeps its pets and care, each where it belongs", async (context) => {
  // Today stands still while the test runs: the care's dates and the screens' "today" are the same day.
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { home, ctx, app, takeUpdate, records } = await oldTemplateApp(context, { key: "pet_care", slug: "pet-care-update", before: BEFORE });
  const { gate } = home.apps;
  const weighed = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const rex = await gate.create(ctx, "pets", { name: "Rex", species: "Dog", breed: "Collie", birthday: "2019-04-02", microchip: "985112000000001" });
  await gate.create(ctx, "pets", { name: "Mittens", species: "Cat" });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-33), kind: "Flea and worm", next_due: day(-3), cost: 1800 });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-355), kind: "Vaccination", next_due: day(10), cost: 6500, notes: "Booster" });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-120), kind: "Medicine", next_due: day(-60) });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-20), kind: "Weigh-in", weight_kg: 21.5 });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-5), kind: "Weigh-in", weight_kg: 22 });
  const before = await records(["pets", "pet_care_events"]);

  const result = await takeUpdate();
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each record exactly as it was, with the date a tick keeps for its Undo new and empty.
  const events = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "pet_care_events");
  const kept = { [events.fields.find((field) => field.key === "due_before").id]: null };
  assert.deepEqual(
    await records(["pets", "pet_care_events"]),
    { pets: before.pets, pet_care_events: before.pet_care_events.map((record) => ({ ...record, ...kept })) },
    "every record exactly as it was"
  );
  const query = async (screen, name, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  const shown = async (screen, name, params = {}) => (await query(screen, name, params)).records.map((row) => row.name ?? row.kind);
  // Pets: each by name; and beside them what's due, as on Care.
  assert.deepEqual(await shown("pets", "pets_shown"), ["Mittens", "Rex"]);
  assert.deepEqual(await shown("pets", "pet_care_events_shown"), await shown("care", "pet_care_events_shown"));
  // Care: reminders overdue (the one two months late too, until it's ticked) or due in the next six weeks, the last two
  // months' care, and every reminder on Calendar.
  const reminders = await shown("care", "pet_care_events_shown");
  assert.deepEqual(reminders, ["Medicine", "Flea and worm", "Vaccination"]);
  const recent = await shown("care", "pet_care_events_shown_2");
  assert.deepEqual(recent, ["Weigh-in", "Weigh-in", "Flea and worm"]);
  const calendar = await shown("calendar", "pet_care_events_shown");
  assert.deepEqual(calendar.sort(), ["Flea and worm", "Medicine", "Vaccination"]);
  // A pet's page: as it was, its reminders, its care log newest first, and its two weigh-ins for the weight chart.
  const id = String(rex.id);
  const page = (await query("pet", "pets_record", { id })).record;
  assert.deepEqual([page.name, page.species, page.breed, page.microchip], ["Rex", "Dog", "Collie", "985112000000001"]);
  assert.deepEqual(await shown("pet", "pet_care_events_shown", { id }), ["Medicine", "Flea and worm", "Vaccination"]);
  assert.deepEqual(await shown("pet", "pet_care_events_shown_2", { id }), ["Weigh-in", "Weigh-in", "Flea and worm", "Medicine", "Vaccination"]);
  assert.deepEqual((await query("pet", "weights", { id })).totals.map((group) => [group.label, group.total]), [[weighed(-20), 21.5], [weighed(-5), 22]]);
});

// A reminder ticked off leaves the list, so its Undo comes from the snackbar on the record by its id; unticking puts back
// the date the tick cleared, on each screen a reminder is ticked on.
test("unticking a reminder puts back the date its tick cleared", async (context) => {
  context.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const home = await appsHome(context, { slug: "pet-care-untick" });
  const ctx = await asOwner(home);
  const { app } = await home.apps.installTemplate(ctx, "pet_care");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime, registry } = home.apps;
  const dueId = (await registry.loadTables(home.options)).find((table) => table.key === "pet_care_events").fields.find((field) => field.key === "next_due").id;
  const rex = await gate.create(ctx, "pets", { name: "Rex", species: "Dog" });
  for (const [screen, place, params] of [["care", "content/0", {}], ["pet", "content/7", { id: String(rex.id) }], ["pets", "content/2/content/1", {}]]) {
    const care = await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-355), kind: "Vaccination", next_due: day(10) });
    const press = (part) => runtime.action(ctx, { slug: app.slug, version: "live", screen, path: `${place}/leading/checkbox/${part}`, row: care.id, params });
    await press("do");
    assert.equal((await gate.get(ctx, "pet_care_events", care.id))[dueId], null, `${screen}: ticked off`);
    await press("undo");
    assert.equal((await gate.get(ctx, "pet_care_events", care.id))[dueId], day(10), `${screen}: unticked`);
  }
});

// Costs: the last year's care, by pet with the year's grand total and by kind of care; care older than a year counts
// on neither, though a pet's own costs (its rollup) are all its care.
test("Costs totals the last year's care by pet and by kind, and a pet's costs are all of its care", async (context) => {
  holdToday(context);
  const home = await appsHome(context, { slug: "pet-care-costs" });
  const ctx = await asOwner(home);
  const { app, errors } = await home.apps.installTemplate(ctx, "pet_care");
  assert.deepEqual(errors, []);
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime } = home.apps;
  const rex = await gate.create(ctx, "pets", { name: "Rex", species: "Dog" });
  const mittens = await gate.create(ctx, "pets", { name: "Mittens", species: "Cat" });
  for (const [pet, days, kind, cost] of [[rex, -10, "Vaccination", 6500], [rex, -100, "Flea and worm", 1800], [rex, -400, "Vet visit", 9000], [mittens, -30, "Vet visit", 4500]]) {
    await gate.create(ctx, "pet_care_events", { pet: pet.id, on: day(days), kind, cost });
  }
  const query = (screen, name, params = {}) => runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  const sorted = (rows) => rows.sort(([a], [b]) => String(a).localeCompare(String(b)));
  const byPet = await query("costs", "byPet");
  assert.deepEqual([sorted(byPet.totals.map((group) => [group.label, group.total])), byPet.grandTotal.total], [[["Mittens", 4500], ["Rex", 8300]], 12800], JSON.stringify(byPet));
  assert.deepEqual(sorted((await query("costs", "byKind")).totals.map((group) => [group.key, group.total])), [["Flea and worm", 1800], ["Vaccination", 6500], ["Vet visit", 4500]]);
  const costs = async (pet) => (await query("pet", "pets_record", { id: String(pet.id) })).record.costs;
  assert.deepEqual([await costs(rex), await costs(mittens)], [17300, 4500]);
});
