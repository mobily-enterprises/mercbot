import assert from "node:assert/strict";
import test from "node:test";
import { appsHome } from "../support/appsHome.mjs";

// A template's sample is written for a day (`sampleDay`); installed later, its dates move by the whole days from that
// day to the home's today, in the home's time zone, so a sample installed weeks later isn't stale and nothing in it
// comes due at once. The clock is moved: 20 Dec 2026 12:00 UTC is already 21 Dec in Kiritimati (UTC+14).
assert.ok(process.env.TEST_DB_NAME?.trim(), "TEST_DB_NAME must identify a disposable test database.");
assert.equal(process.env.DB_NAME, process.env.TEST_DB_NAME, "DB_NAME must match the dedicated TEST_DB_NAME.");

test("a sample's dates and times move by the days from its sampleDay to the home's today", async (context) => {
  const home = await appsHome(context, { slug: "apps-sample-days" });
  const { userId, options } = home;
  const { gate, registry, homeZone } = home.apps;
  const ctx = home.ctx({ type: "person", id: String(userId), name: "Pat" });
  await homeZone.chooseZone(ctx.actor, "Pacific/Kiritimati", options);
  context.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-20T12:00:00.000Z") });
  const valuesOf = async (tableKey, keys) => {
    const table = (await registry.loadTables(options)).find((entry) => entry.key === tableKey);
    const id = (key) => table.fields.find((field) => field.key === key).id;
    const { records } = await gate.read(ctx, tableKey);
    return records.map((record) => keys.map((key) => record[id(key)])).sort();
  };

  await context.test("a date moves by the days between: Invoices, written for 3 Dec, installed on 21 Dec, 18 days on", async () => {
    const { errors, skipped } = await home.apps.installTemplate(ctx, "invoices", { sample: true });
    assert.deepEqual([errors, skipped], [[], 0]);
    assert.deepEqual(await valuesOf("invoices", ["number", "issued", "due"]), [
      ["INV-1041", "2026-11-20", "2026-12-20"],
      ["INV-1042", "2026-12-12", "2027-01-11"]
    ]);
  });

  await context.test("a date and time moves by as many whole days, keeping its time: Appointments, written for 28 Nov, 23 days on", async () => {
    const { errors, skipped } = await home.apps.installTemplate(ctx, "appointments", { sample: true });
    assert.deepEqual([errors, skipped], [[], 0]);
    const starts = (await valuesOf("appointments", ["name", "starts"])).map(([name, at]) => [name, new Date(at).toISOString()]);
    assert.deepEqual(starts, [
      ["Lena Novak", "2026-12-24T10:00:00.000Z"],
      ["Sam Patel", "2026-12-25T13:30:00.000Z"]
    ]);
  });
});
