/**
 * A home's tone and each bot's own (D-276): how the home's bots sound in chats, one of five levels.
 * - home_tones: one home's tone, chosen by its owners (the welcome chat or Settings); a home with no row is Neutral.
 *   Goes with its home.
 * - bots.tone: a bot's own tone, null to follow its home's (every bot before this follows its home's).
 *
 * Only adds (expand): a new table, and a nullable column the release before never reads or writes. bots is small (a
 * home's few bots), but the release before keeps writing it while this runs: its check is added NOT VALID, a change to
 * the catalog alone, and validated after, which reads the table without blocking its writes; a short lock_timeout
 * fails this migration rather than queueing a turn's writes behind a long query on bots.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";
const LEVELS = "'serious', 'balanced', 'neutral', 'playful', 'very_playful'";

exports.up = async function up(knex) {
  await knex.raw(`create table if not exists home_tones (
    id bigserial primary key,
    workspace_id bigint not null references workspaces (id) on delete cascade,
    tone character varying(16) not null,
    updated_at timestamptz not null default current_timestamp,
    constraint home_tones_tone_check check (tone in (${LEVELS}))
  )`);
  await knex.raw("create unique index if not exists ux_home_tones_key on home_tones (workspace_id)");
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    await trx.raw("alter table bots add column if not exists tone character varying(16)");
    // Added once: a run this migration didn't finish may have added it already.
    const { rows } = await trx.raw("select 1 from pg_constraint where conname = 'bots_tone_check'");
    if (!rows.length) await trx.raw(`alter table bots add constraint bots_tone_check check (tone in (${LEVELS})) not valid`);
  });
  await knex.raw("alter table bots validate constraint bots_tone_check");
};

exports.down = async function down(knex) {
  await knex.raw("alter table bots drop column if exists tone");
  await knex.raw("drop table if exists home_tones");
};

// The bots change runs in a transaction of its own, so its lock_timeout ends with it.
exports.config = { transaction: false };
