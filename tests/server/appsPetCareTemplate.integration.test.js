import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { __testables } from "../../packages/apps/src/server/templates.js";
import { NO_CONNECTED_APPS } from "../support/appsFeatures.mjs";
import { appsHome } from "../support/appsHome.mjs";
import { startBotRecords } from "../support/botRecords.mjs";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// Pet care, remade on the ready-made pieces: an app made from the old template (pets in a table, care in a table and a
// calendar) takes the new version with Has updates and keeps every record exactly as it was, each now in the right
// place: its pets in their list, what's due from last month to six weeks ahead as reminders, the last two months' care
// under Recent care, and on a pet's page its reminders, its care log, newest first, and its weigh-ins for the chart.
const { TEMPLATES } = __testables;
const BEFORE = JSON.parse(await readFile(new URL("../support/petCareTemplateBefore.json", import.meta.url), "utf8"));

test("an app on the old Pet care takes the new one and keeps its pets and care, each where it belongs", async (context) => {
  const cleanup = cleanupStack(context);
  const knex = await connectTestDatabase();
  cleanup.after(() => knex.destroy());
  const home = await appsHome(cleanup, { slug: "pet-care-update", knex, records: await startBotRecords(knex, cleanup), extras: { inputs: { "mercbot.app-connected": NO_CONNECTED_APPS } } });
  await knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const index = TEMPLATES.findIndex((template) => template.key === "pet_care");
  const now = TEMPLATES[index];
  TEMPLATES[index] = BEFORE;
  cleanup.after(() => { TEMPLATES[index] = now; });
  const { app } = await home.apps.installTemplate(ctx, "pet_care");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate } = home.apps;
  const weighed = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  const rex = await gate.create(ctx, "pets", { name: "Rex", species: "Dog", breed: "Collie", birthday: "2019-04-02", microchip: "985112000000001" });
  await gate.create(ctx, "pets", { name: "Mittens", species: "Cat" });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-33), kind: "Flea and worm", next_due: day(-3), cost: 1800 });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-355), kind: "Vaccination", next_due: day(10), cost: 6500, notes: "Booster" });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-120), kind: "Medicine", next_due: day(-60) });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-20), kind: "Weigh-in", weight_kg: 21.5 });
  await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-5), kind: "Weigh-in", weight_kg: 22 });
  const before = { pets: (await gate.read(ctx, "pets")).records, care: (await gate.read(ctx, "pet_care_events")).records };
  TEMPLATES[index] = now;

  const result = await home.apps.takeTemplateUpdate(app.slug, ctx.actor, home.options);
  assert.deepEqual(result, { updated: true, forked: false }, JSON.stringify(result));
  // Each record exactly as it was, with the date a tick keeps for its Undo new and empty.
  const events = (await home.apps.registry.loadTables(home.options)).find((table) => table.key === "pet_care_events");
  const kept = { [events.fields.find((field) => field.key === "due_before").id]: null };
  assert.deepEqual(
    { pets: (await gate.read(ctx, "pets")).records, care: (await gate.read(ctx, "pet_care_events")).records },
    { pets: before.pets, care: before.care.map((record) => ({ ...record, ...kept })) },
    "every record exactly as it was"
  );
  const query = async (screen, name, params = {}) => home.apps.runtime.query(ctx, { slug: app.slug, screen, query: name, params });
  const shown = async (screen, name, params = {}) => (await query(screen, name, params)).records.map((row) => row.name ?? row.kind);
  // Pets: each by name; and beside them what's due, as on Care.
  assert.deepEqual(await shown("pets", "pets_shown"), ["Mittens", "Rex"]);
  assert.deepEqual(await shown("pets", "pet_care_events_shown"), await shown("care", "pet_care_events_shown"));
  // Care: reminders from last month to six weeks ahead (never the one two months late), the last two months' care, and
  // every reminder on Calendar.
  const reminders = await shown("care", "pet_care_events_shown");
  assert.deepEqual(reminders, ["Flea and worm", "Vaccination"]);
  const recent = await shown("care", "pet_care_events_shown_2");
  assert.deepEqual(recent, ["Weigh-in", "Weigh-in", "Flea and worm"]);
  const calendar = await shown("calendar", "pet_care_events_shown");
  assert.deepEqual(calendar.sort(), ["Flea and worm", "Medicine", "Vaccination"]);
  // A pet's page: as it was, its reminders, its care log newest first, and its two weigh-ins for the weight chart.
  const id = String(rex.id);
  const page = (await query("pet", "pets_record", { id })).record;
  assert.deepEqual([page.name, page.species, page.breed, page.microchip], ["Rex", "Dog", "Collie", "985112000000001"]);
  assert.deepEqual(await shown("pet", "pet_care_events_shown", { id }), ["Flea and worm", "Vaccination"]);
  assert.deepEqual(await shown("pet", "pet_care_events_shown_2", { id }), ["Weigh-in", "Weigh-in", "Flea and worm", "Medicine", "Vaccination"]);
  assert.deepEqual((await query("pet", "weights", { id })).totals.map((group) => [group.label, group.total]), [[weighed(-20), 21.5], [weighed(-5), 22]]);
});

// A reminder ticked off leaves the list, so its Undo comes from the snackbar on the record by its id; unticking puts back
// the date the tick cleared, on each screen a reminder is ticked on.
test("unticking a reminder puts back the date its tick cleared", async (context) => {
  const home = await appsHome(context, { slug: "pet-care-untick" });
  await home.knex("workspace_memberships").insert({ workspace_id: home.workspaceId, user_id: home.userId, role_sid: "owner", status: "active" }).onConflict(["workspace_id", "user_id"]).merge();
  const ctx = home.ctx({ type: "person", id: String(home.userId), name: "Pat" });
  const { app } = await home.apps.installTemplate(ctx, "pet_care");
  await home.apps.apps.publish(ctx.actor, app.slug, { canManage: true }, home.options);
  const { gate, runtime, registry } = home.apps;
  const dueId = (await registry.loadTables(home.options)).find((table) => table.key === "pet_care_events").fields.find((field) => field.key === "next_due").id;
  const rex = await gate.create(ctx, "pets", { name: "Rex", species: "Dog" });
  const day = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  for (const [screen, place, params] of [["care", "content/0", {}], ["pet", "content/7", { id: String(rex.id) }], ["pets", "content/2/content/1", {}]]) {
    const care = await gate.create(ctx, "pet_care_events", { pet: rex.id, on: day(-355), kind: "Vaccination", next_due: day(10) });
    const press = (part) => runtime.action(ctx, { slug: app.slug, version: "live", screen, path: `${place}/leading/checkbox/${part}`, row: care.id, params });
    await press("do");
    assert.equal((await gate.get(ctx, "pet_care_events", care.id))[dueId], null, `${screen}: ticked off`);
    await press("undo");
    assert.equal((await gate.get(ctx, "pet_care_events", care.id))[dueId], day(10), `${screen}: unticked`);
  }
});
