import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270123120000_internet_day_shares.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// A home's internet days counted before the gateways took shares start from what they used
// (20270123120000_internet_day_shares.cjs), so a day that is spent stays spent: in a schema of the test's own inside a
// transaction rolled back after, the internet_days table as small as the migration needs it.

/** Runs `work` on a schema of the test's own holding these internet days, rolled back after. */
async function withDays(context, { taken }, days, work) {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `internet_shares_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw(`CREATE TABLE internet_days (id bigint PRIMARY KEY, bytes_in bigint DEFAULT 0 NOT NULL,
      bytes_out bigint DEFAULT 0 NOT NULL${taken ? ", bytes_taken bigint DEFAULT 0 NOT NULL" : ""})`);
    await trx("internet_days").insert(days);
    await work(trx);
  } finally {
    await trx.rollback();
  }
}

const taken = async (trx) => (await trx("internet_days").select("id", "bytes_taken").orderBy("id"))
  .map((day) => [Number(day.id), Number(day.bytes_taken)]);

test("each day counted before shares starts with what it received and sent as taken", async (context) => {
  await withDays(context, { taken: false }, [
    { id: 1, bytes_in: 700, bytes_out: 300 },
    { id: 2, bytes_in: 0, bytes_out: 0 }
  ], async (trx) => {
    await migration.up(trx);
    assert.deepEqual(await taken(trx), [[1, 1000], [2, 0]]);
  });
});

test("a day whose gateways already took more than it used keeps what they took", async (context) => {
  await withDays(context, { taken: true }, [
    { id: 1, bytes_in: 700, bytes_out: 300, bytes_taken: 4000 },
    { id: 2, bytes_in: 700, bytes_out: 300, bytes_taken: 200 }
  ], async (trx) => {
    await migration.up(trx);
    assert.deepEqual(await taken(trx), [[1, 4000], [2, 1000]]);
  });
});
