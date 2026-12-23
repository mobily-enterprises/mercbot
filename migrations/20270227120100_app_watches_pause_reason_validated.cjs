/**
 * The rows already in app_watches checked against what 20270227120000_app_watches_pause_reason_check.cjs says they may
 * hold. Its own migration, so its transaction holds only VALIDATE's lock, which lets writes go on while the rows are
 * read. A row that breaks the check stops it, naming the check; nothing is changed or deleted. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table app_watches validate constraint ck_app_watches_pause_reason");
};

/** Nothing to undo: a validated check is the same check, and 20270227120000's down drops it. */
exports.down = async function down() {};
