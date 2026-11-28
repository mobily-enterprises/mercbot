/**
 * Every page of a chat shows the step a working bot is on, also a page opened while it works (stepLine.js). Only adds
 * (expand): columns the release before never reads, on agent_runs, whose rows last only while a run does.
 * - `agent_runs.doing`: the step's words, as the status line says them ("Opening facebook.com…"); null before the run's
 *   first step.
 * - `agent_runs.doing_at`: when the status line started saying them.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw("alter table agent_runs add column doing text, add column doing_at timestamp with time zone");
};

exports.down = async function down(knex) {
  await knex.raw("alter table agent_runs drop column if exists doing_at, drop column if exists doing");
};
