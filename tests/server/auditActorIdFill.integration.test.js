import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import test from "node:test";
import migration from "../../migrations/20270205120000_audit_events_actor_id.cjs";
import { connectTestDatabase } from "../support/testDatabase.mjs";

// The audit trail's entries written before `actor_id` (20270205120000_audit_events_actor_id.cjs) get their actor's id
// from `actor`, a range of ids at a time, in a schema of the test's own inside a transaction rolled back after.

test("every entry written before gets its actor's id, whatever the gaps between ids and the ranges", async (context) => {
  const knex = await connectTestDatabase();
  context.after(() => knex.destroy());
  const schema = `actor_ids_${randomBytes(4).toString("hex")}`;
  const trx = await knex.transaction();
  try {
    await trx.raw(`CREATE SCHEMA ${schema}`);
    await trx.raw(`SET LOCAL search_path TO ${schema}`);
    await trx.raw("CREATE TABLE audit_events (id bigint PRIMARY KEY, actor jsonb NOT NULL, actor_id text)");
    const ids = [3, 4, 5, 9, 17, 18, 40];
    await trx("audit_events").insert(ids.map((id) => ({ id, actor: { type: id % 2 ? "person" : "bot", id: id === 9 ? 9 : `a-${id}`, name: "Ana" } })));
    await trx("audit_events").insert({ id: 41, actor: { type: "system" } });
    await migration.fillActorIds(trx, { batch: 2 });
    const filled = await trx("audit_events").orderBy("id").pluck("actor_id");
    assert.deepEqual(filled, ["a-3", "a-4", "a-5", "9", "a-17", "a-18", "a-40", null]);
  } finally {
    await trx.rollback();
  }
});
