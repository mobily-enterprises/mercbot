import assert from "node:assert/strict";

/** Waits until a statement of this database that starts with `statement` waits on a lock; fails after 10 seconds. */
export async function waitingOn(knex, statement) {
  for (const until = Date.now() + 10_000; Date.now() < until;) {
    const { rows: [row] } = await knex.raw(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE ?",
      [`${statement}%`]
    );
    if (row.n) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`nothing waited on a lock running ${statement}`);
}

/**
 * A home deleted while `operation` is stopped part way (D-130's lock order): `stop(held)` takes, in a transaction of the
 * test's, what the operation needs next; the operation runs until it waits on a statement starting with `stoppedAt`; the
 * home's delete starts then, and the hold ends once the delete waits. An operation that locked one of the home's rows
 * before the home would deadlock with the delete there, and PostgreSQL would break one of them off. Answers how each
 * ended: `{ deleted: { count } | { error }, operation: { value } | { error } }`.
 * @param {{ knex: import("knex").Knex, workspaceId: string }} home
 * @param {{ stop: (held: import("knex").Knex.Transaction) => Promise<unknown>, stoppedAt: string, operation: () => Promise<unknown> }} how
 */
export async function deletedWhileStopped({ knex, workspaceId }, { stop, stoppedAt, operation }) {
  const held = await knex.transaction();
  await stop(held);
  let working = null;
  let deleting = null;
  try {
    working = operation().then((value) => ({ value }), (error) => ({ error: error.message }));
    await waitingOn(knex, stoppedAt);
    deleting = knex("workspaces").where({ id: workspaceId }).del().then((count) => ({ count }), (error) => ({ error: error.message }));
    await waitingOn(knex, 'delete from "workspaces"');
    await held.commit();
  } finally {
    if (!held.isCompleted()) await held.rollback();
  }
  return { deleted: await deleting, operation: await working };
}

/**
 * Stops an operation at its first insert into `table` (deletedWhileStopped's `stop` and `stoppedAt`): the test's
 * transaction holds the table in share mode, which an insert waits on.
 * @param {string} table
 */
export const stoppedAtInsert = (table) => ({
  stop: (held) => held.raw(`LOCK TABLE ${table} IN SHARE MODE`),
  stoppedAt: `insert into "${table}"`
});

/** How the delete and the operation ended (deletedWhileStopped's answer), an operation's answer left out. */
export const outcome = ({ deleted, operation }) => ({ deleted, operationError: operation.error ?? null });

/** The outcome when the operation held the home first: the delete of one home, and no error. */
export const BOTH_FINISHED = Object.freeze({ deleted: { count: 1 }, operationError: null });
