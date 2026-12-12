/**
 * A goal's spending in its own chat (packages/account/src/server/usage.js spentSince with `chatId`, read at each of its
 * rounds, D-48 amended 2026-12-12) adds up what its bot did for its person in that chat since the goal began, from the
 * per-call rows while they're kept (D-73). ix_usage_events_goal (workspace_id, bot_id, user_id, created_at) narrows to
 * the bot and person only, so each round read every call the person made with that bot in their other chats too, as
 * many more as that history grows. This one leads with what the read filters, the chat included, so it reads the chat's
 * calls alone.
 *
 * usage_events is partitioned by day, so it's built the online way, as ix_usage_events_goal was
 * (20261222060000_usage_events_goal_index.cjs): first on the parent alone (ON ONLY, which reads no rows), which every
 * partition made from then on gets as it's made; then CONCURRENTLY on each partition already there that hasn't one, so
 * calls keep being recorded meanwhile, each attached to the parent's, which is whole once every partition has its own. A
 * partition dropped meanwhile (its days past their keep) is passed over, and a build an earlier run left unfinished (an
 * invalid index) is made again. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
const PARENT = "ix_usage_events_goal_chat";
const COLUMNS = "(workspace_id, bot_id, user_id, chat_id, created_at)";

/** The partitions of usage_events with no index of their own attached to the parent's. */
async function unindexed(knex) {
  const { rows } = await knex.raw(`
    select c.relname as name from pg_inherits i join pg_class c on c.oid = i.inhrelid
    where i.inhparent = 'usage_events'::regclass
      and not exists (
        select 1 from pg_inherits attached join pg_index x on x.indexrelid = attached.inhrelid
        where attached.inhparent = to_regclass(?) and x.indrelid = c.oid
      )
    order by c.relname`, [PARENT]);
  return rows.map((row) => row.name);
}

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(`CREATE INDEX IF NOT EXISTS ${PARENT} ON ONLY usage_events ${COLUMNS}`);
  for (const partition of await unindexed(knex)) {
    const name = `${partition}_goal_chat`;
    const { rows: [left] } = await knex.raw("select x.indisvalid as valid from pg_index x where x.indexrelid = to_regclass(?)", [name]);
    if (left && !left.valid) await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ??", [name]);
    try {
      await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ?? ON ?? ${COLUMNS}`, [name, partition]);
      await knex.raw("ALTER INDEX ?? ATTACH PARTITION ??", [PARENT, name]);
    } catch (error) {
      const { rows: [still] } = await knex.raw("select to_regclass(?) as found", [partition]);
      if (still.found) throw error;
    }
  }
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  // An index on a partitioned table can't be dropped CONCURRENTLY; its partitions' go with it.
  await knex.raw(`DROP INDEX IF EXISTS ${PARENT}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
