import assert from "node:assert/strict";
import test from "node:test";
import { createScriptPool } from "../../packages/apps/src/server/scriptPool.js";
import { runTemplateScript } from "../support/templateScripts.mjs";

// Plant care's Watered and its Undo write the plant's history and the plant itself: their own tests (in the template)
// compare only what they say, so what each saves is checked here, call by call, as the script makes it.
const WRITES = new Set(["create", "update", "markObsolete"]);
const pool = createScriptPool({ warm: 1, size: 1 });
test.after(() => pool.close());

/** Plant care's `script` run on `records` for plant 1 on 2026-06-08: what it said and the record writes it made. */
async function run(script, records) {
  const { value, calls } = await runTemplateScript(pool, "plants", script, { input: { id: "1" }, today: "2026-06-08", records });
  return { value, writes: calls.filter((call) => WRITES.has(call.operation)) };
}

const fern = (values) => ({ name: "Fern", water_every_days: 7, ...values });

test("Watered keeps the watering with what it replaces and sets the next watering a week on, as set", async () => {
  const { value, writes } = await run("watered", { plants: [fern({ last_watered: "2026-06-01", next_water: "2026-06-08" })], plant_waterings: [] });
  assert.deepEqual(value, { notify: "Watered Fern." });
  assert.deepEqual(writes, [
    { operation: "create", args: ["plant_waterings", { plant: "1", watered_on: "2026-06-08", before_last: "2026-06-01", before_next: "2026-06-08", before_pace: null }] },
    { operation: "update", args: ["plants", "1", { last_watered: "2026-06-08", next_water: "2026-06-15" }] }
  ]);
});

test("Watered on a plant watered today already writes nothing", async () => {
  const { value, writes } = await run("watered", { plants: [fern({ last_watered: "2026-06-08", next_water: "2026-06-15" })], plant_waterings: [] });
  assert.deepEqual([value, writes], [{}, []]);
});

test("Undo watering puts back the pace the plant was watered at before it", async () => {
  const { value, writes } = await run("not_watered", {
    plants: [fern({ last_watered: "2026-06-08", next_water: "2026-06-17", pace_days: 9 })],
    plant_waterings: [{ plant: "1", watered_on: "2026-06-08", before_last: "2026-06-01", before_next: "2026-06-08", before_pace: 7 }]
  });
  assert.deepEqual(value, { notify: "Not watered: Fern." });
  assert.deepEqual(writes, [
    { operation: "markObsolete", args: ["plant_waterings", "1"] },
    { operation: "update", args: ["plants", "1", { last_watered: "2026-06-01", next_water: "2026-06-08", pace_days: 7 }] }
  ]);
});

test("Undo watering of the watering that learned the pace leaves the pace unlearned", async () => {
  const { writes } = await run("not_watered", {
    plants: [fern({ last_watered: "2026-06-08", next_water: "2026-06-15", pace_days: 7 })],
    plant_waterings: [{ plant: "1", watered_on: "2026-06-08", before_last: "2026-06-01", before_next: "2026-06-08" }]
  });
  assert.deepEqual(writes, [
    { operation: "markObsolete", args: ["plant_waterings", "1"] },
    { operation: "update", args: ["plants", "1", { last_watered: "2026-06-01", next_water: "2026-06-08", pace_days: null }] }
  ]);
});

test("Undo watering with no watering to take back writes nothing", async () => {
  const { value, writes } = await run("not_watered", { plants: [fern({ last_watered: "2026-06-01", next_water: "2026-06-08" })], plant_waterings: [] });
  assert.deepEqual([value, writes], [{}, []]);
});
