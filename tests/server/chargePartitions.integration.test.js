import assert from "node:assert/strict";
import test from "node:test";
import { createRetention } from "../../packages/account/src/server/retention.js";
import { cleanupStack } from "../support/cleanupStack.mjs";
import { tempFolder } from "../support/tempFolder.mjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The usage tables' partitions (D-73), made and dropped by the upkeep's sweep through the baseline's
// mercbot_charge_partitions(now, keep_days): each AI call's own row is kept 14 days in a partition a day (made from
// yesterday to 30 days ahead, and dropped whole once past its keep), and the daily totals in a partition a month (made
// from last month to two months ahead). The sweep runs on a moved clock: today is 20 January 2999, so every partition
// the test reads is one only it makes. A sweep drops every per-call day older than its keep, so the file's own copy of
// the database gets today's back when each test ends.

const TODAY = "2999-01-20";
const NOW = new Date(`${TODAY}T12:00:00.000Z`);

/** A day's partition name, `usage_events_YYYYMMDD`, `days` after TODAY. */
function dayAfter(days) {
  const day = new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + days * 86400000).toISOString().slice(0, 10);
  return `usage_events_${day.replaceAll("-", "")}`;
}

/** The sweep on the moved clock, with its files volume not there, so it archives nothing. */
async function setup(context) {
  const knex = await connectTestDatabase();
  const cleanup = cleanupStack(context);
  cleanup.after(() => knex.destroy());
  cleanup.after(async () => {
    for (const table of await partitionsOf(knex, "usage_events", /^usage_events_299\d{5}$/u)) await knex.raw("drop table if exists ??", [table]);
    for (const table of await partitionsOf(knex, "usage_daily", /^usage_daily_299\d{3}$/u)) await knex.raw("drop table if exists ??", [table]);
    await knex.raw("select mercbot_charge_partitions(now(), 14)");
  });
  // A files folder with no volume's marker in it: the sweep makes and drops partitions, then stops before archiving.
  const env = { MERCBOT_FILES_DIR: await tempFolder(cleanup, "charge-partitions-") };
  const retention = createRetention({
    resources: { usageJobs: {} }, systemContext: () => ({}), env, knex, archivedColumns: [], filesSync: () => null, now: () => NOW
  });
  return { knex, retention };
}

/** The partitions of `parent` whose names `matching` matches, in order. */
async function partitionsOf(knex, parent, matching) {
  const { rows } = await knex.raw(
    "select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid where i.inhparent = ?::regclass order by 1",
    [parent]
  );
  return rows.map((row) => row.name).filter((name) => matching.test(name));
}

/** Makes a per-call day's partition, `days` after TODAY, with one call in it. */
async function callDay(knex, days) {
  const name = dayAfter(days);
  const from = new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + days * 86400000);
  const to = new Date(from.getTime() + 86400000);
  // A partition's bounds are part of its definition, never a bound value: the test's own dates, written in.
  await knex.raw(`create table ?? partition of usage_events for values from ('${from.toISOString()}') to ('${to.toISOString()}')`, [name]);
  await knex("usage_events").insert({ workspace_id: 0, created_at: new Date(from.getTime() + 3600000).toISOString(), kind: "premium" });
  return name;
}

test("a sweep makes each per-call day's partition from yesterday to 30 days ahead, and none further", async (context) => {
  const { knex, retention } = await setup(context);
  assert.deepEqual(await retention.sweep(), []);
  const made = Array.from({ length: 32 }, (_, index) => dayAfter(index - 1));
  assert.deepEqual(await partitionsOf(knex, "usage_events", /^usage_events_299\d{5}$/u), made);
  assert.deepEqual([made[0], made.at(-1)], ["usage_events_29990119", "usage_events_29990219"]);
});

test("a sweep keeps the per-call day 14 days back with its calls, and drops the day 15 back whole", async (context) => {
  const { knex, retention } = await setup(context);
  const dropped = await callDay(knex, -15);
  const kept = await callDay(knex, -14);
  assert.deepEqual([dropped, kept], ["usage_events_29990105", "usage_events_29990106"]);
  await retention.sweep();
  const days = await partitionsOf(knex, "usage_events", /^usage_events_299\d{5}$/u);
  assert.deepEqual(days.slice(0, 2), ["usage_events_29990106", "usage_events_29990119"]);
  assert.deepEqual((await knex.raw("select to_regclass(?) as kept, to_regclass(?) as dropped", [kept, dropped])).rows[0], { kept, dropped: null });
  assert.equal(Number((await knex(kept).count("* as calls"))[0].calls), 1);
});

test("a sweep makes the daily totals' month partitions from last month to two months ahead, and none further", async (context) => {
  const { knex, retention } = await setup(context);
  await retention.sweep();
  assert.deepEqual(await partitionsOf(knex, "usage_daily", /^usage_daily_299\d{3}$/u), [
    "usage_daily_299812", "usage_daily_299901", "usage_daily_299902", "usage_daily_299903"
  ]);
});
