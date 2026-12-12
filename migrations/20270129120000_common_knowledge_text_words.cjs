/**
 * An entry of the home's common knowledge (D-119) holds a character that isn't white space. Its check from
 * 20261122140000_bot_memory.cjs (now common_knowledge_text_check, `length(btrim(text)) > 0`) trims spaces alone, so the
 * database took an entry of only tabs or line breaks, which the code never writes (commonKnowledgeRepository.js
 * addFromCard trims the card's text and refuses it empty). This one, common_knowledge_text_words, refuses it too.
 *
 * Only adds (expand): a check beside the one there, whose rows it keeps a subset of; the code of the release before never
 * writes a row it refuses. It's added NOT VALID, a change to the catalog alone, and validated after, which reads the
 * table without blocking its writes; a short lock_timeout fails this migration rather than queueing a turn's writes
 * behind a long query on the table. A row already there of white space alone stops the validation, naming the check.
 * @param {import('knex').Knex} knex
 */

const LOCK_TIMEOUT = "5s";

exports.up = async function up(knex) {
  await knex.transaction(async (trx) => {
    await trx.raw(`set local lock_timeout = '${LOCK_TIMEOUT}'`);
    // Added once: a run this migration didn't finish may have added it already.
    const { rows } = await trx.raw("select 1 from pg_constraint where conname = 'common_knowledge_text_words'");
    if (!rows.length) await trx.raw("alter table common_knowledge add constraint common_knowledge_text_words check (text ~ '\\S') not valid");
  });
  await knex.raw("alter table common_knowledge validate constraint common_knowledge_text_words");
};

exports.down = async function down(knex) {
  await knex.raw("alter table common_knowledge drop constraint if exists common_knowledge_text_words");
};

// The check is added in a transaction of its own, so its lock_timeout ends with it.
exports.config = { transaction: false };
