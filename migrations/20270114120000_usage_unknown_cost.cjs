/**
 * An AI call's cost may be unknown (D-272): Mercbot keeps no price list, so a call whose provider reports no cost is
 * recorded with none, never as $0.
 * - usage_events.cost_nano may be null (its partitions follow their table): an unknown cost. Its default stays 0.
 * - usage_daily, usage_monthly and usage_tasks_daily gain unknown_cost_calls: the calls each row adds up whose cost is
 *   unknown, counted apart from cost_nano, which adds up the known costs only (the daily totals' partitions follow).
 * @param {import('knex').Knex} knex
 */

const TOTALS = Object.freeze(["usage_daily", "usage_monthly", "usage_tasks_daily"]);

exports.up = async function up(knex) {
  await knex.raw("alter table usage_events alter column cost_nano drop not null");
  for (const table of TOTALS) await knex.raw("alter table ?? add column unknown_cost_calls integer not null default 0", [table]);
};

exports.down = async function down(knex) {
  for (const table of TOTALS) await knex.raw("alter table ?? drop column if exists unknown_cost_calls", [table]);
  await knex.raw("update usage_events set cost_nano = 0 where cost_nano is null");
  await knex.raw("alter table usage_events alter column cost_nano set not null");
};

// Dropping NOT NULL takes away a rule rather than adding: the release still running beside it writes every call's cost
// as it did (a number), and reads a null one as 0 (Number(null)), which is what it counted before.
exports.contracts = "usage_events.cost_nano may be null, an unknown cost; the totals add unknown_cost_calls. Nothing a running release reads or writes is taken away.";
