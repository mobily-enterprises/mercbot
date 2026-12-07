/**
 * Which AI path a call was on (D-73, amended 7 Dec 2026): each AI call's row says the chat it was for, what kind of chat
 * that is, the app whose chat it is, and the person's message whose turn caused it.
 * - usage_events gains chat_id (the conversation, or null), chat_kind ('direct', a person's one-to-one chat with a bot;
 *   'room'; 'app', an app's own chat; or null), app_id (for an app's chat, or null) and turn_id (the id of the person's
 *   message every call of its turn shares, or null for work no message caused). Every row before them has none.
 * - Two checks keep them whole, for every row written from now on: a kind Mercbot knows, a chat and its kind together,
 *   and an app only for an app's chat.
 *
 * usage_events is large and partitioned by day, and the release before keeps writing it while this runs. Both steps
 * take the table's ACCESS EXCLUSIVE lock (the parent's and each partition's, its partitions following their table), for
 * a moment only, with a short lock_timeout so a long query on the table fails this migration rather than queueing every
 * call's insert behind it:
 * 1. ADD COLUMN, nullable without a default: a change to the catalog alone, no rewrite and no scan.
 * 2. ADD CONSTRAINT … NOT VALID: checks the rows written from now on, never reads the rows already there (all null,
 *    which both checks allow). New partitions (mercbot_charge_partitions) are made with them.
 * No index: nothing reads by chat or turn yet (Spending and the reports read the totals, a goal's spending the home,
 * bot and person). Only adds (expand): the release before writes none of these, which leaves them null.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";

exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    await trx.raw(`alter table usage_events
      add column if not exists chat_id bigint,
      add column if not exists chat_kind character varying(8),
      add column if not exists app_id character varying(24),
      add column if not exists turn_id bigint`);
    await trx.raw(`alter table usage_events
      add constraint ck_usage_events_chat_kind check (chat_kind in ('direct', 'room', 'app')) not valid,
      add constraint ck_usage_events_chat check (
        (chat_id is null) = (chat_kind is null) and (app_id is null) = (chat_kind is distinct from 'app')
      ) not valid`);
  });
};

exports.down = async function down(knex) {
  await knex.raw(`alter table usage_events
    drop constraint if exists ck_usage_events_chat,
    drop constraint if exists ck_usage_events_chat_kind,
    drop column if exists turn_id,
    drop column if exists app_id,
    drop column if exists chat_kind,
    drop column if exists chat_id`);
};

// The transaction is the migration's own, so its lock_timeout ends with it.
exports.config = { transaction: false };
