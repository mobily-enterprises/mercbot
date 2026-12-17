/**
 * The Activity filter's people, bots and scripts (auditReads.js actorsListed) are the distinct actor ids of a home's
 * trail, listed by the audit_events handle's distinctValues in one statement, which takes a plain stored field. The
 * actor's id lived only inside the `actor` jsonb, so it gets a column of its own, `actor_id`, and an index on
 * (workspace_id, actor_id) for distinctValues to jump along.
 *
 * On a live, possibly large table, each step holds only short locks:
 * - the nullable column is added with no default (no table rewrite), together with a trigger that sets it from
 *   `actor ->> 'id'` on every insert and every change of `actor`, whoever writes: this release, the release before that
 *   keeps serving while this one migrates and starts (it knows nothing of the column), a test seeding rows by hand;
 * - the rows written before are filled in by id ranges of BATCH, each its own short statement, so no row stays locked
 *   long and writes go on meanwhile. A row inserted from here on has the trigger, and the rows before were all committed
 *   when the column was added (it waits for them), so the ranges up to the highest id then reach every row left;
 * - the index is built CONCURRENTLY, after the fill, so the trail keeps taking writes while it builds; a build an
 *   earlier run left unfinished (an invalid index) is dropped and made again.
 * The servers of this release start after the migration, so every row they read has its `actor_id`. Running it again
 * changes nothing more. Only adds (expand).
 */
const INDEX = "ix_audit_events_actor_id";
const BATCH = 10000;

/**
 * Sets `actor_id` from `actor` on the rows that lack it, a range of `batch` ids a statement.
 * @param {import('knex').Knex} knex
 * @param {{ batch?: number }} [options]
 */
async function fillActorIds(knex, { batch = BATCH } = {}) {
  const { rows: [{ first, last }] } = await knex.raw("select min(id) as first, max(id) as last from audit_events");
  if (first === null) return;
  for (let from = Number(first) - 1; from < Number(last); from += batch) {
    await knex.raw("update audit_events set actor_id = actor ->> 'id' where id > ? and id <= ? and actor_id is null", [from, from + batch]);
  }
}

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw("ALTER TABLE audit_events ADD COLUMN IF NOT EXISTS actor_id text");
    await trx.raw(`CREATE OR REPLACE FUNCTION audit_events_actor_id() RETURNS trigger LANGUAGE plpgsql AS $$
    begin
      new.actor_id := new.actor ->> 'id';
      return new;
    end
    $$`);
    await trx.raw(`CREATE OR REPLACE TRIGGER audit_events_actor_id BEFORE INSERT OR UPDATE OF actor ON audit_events
      FOR EACH ROW EXECUTE FUNCTION audit_events_actor_id()`);
  });
  await fillActorIds(knex);
  const { rows: [left] } = await knex.raw("select x.indisvalid as valid from pg_index x where x.indexrelid = to_regclass(?)", [INDEX]);
  if (left && !left.valid) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX}`);
  await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${INDEX} ON audit_events (workspace_id, actor_id)`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${INDEX}`);
  await knex.raw("DROP TRIGGER IF EXISTS audit_events_actor_id ON audit_events");
  await knex.raw("DROP FUNCTION IF EXISTS audit_events_actor_id()");
  await knex.raw("ALTER TABLE audit_events DROP COLUMN IF EXISTS actor_id");
};

exports.fillActorIds = fillActorIds;

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
