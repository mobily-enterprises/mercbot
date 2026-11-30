/**
 * The person's Stop on a bot's work in a chat (D-171): it marks the work's own run, and the server running it reads the
 * mark at the run's next heartbeat (workStops.js). Only adds (expand): columns the release before never reads, on rows
 * that last only while their run does.
 * - `agent_runs.stoppable`: the run is a reply, a goal round, a connect follow-up or a held computer's warning turn,
 *   which its person may stop; false for a request's step and a discussion's turn, which have Cancel and Stop on their
 *   cards.
 * - `agent_runs.stop_asked_at`, `bot_routines.run_stop_asked_at`, `app_jobs.stop_asked_at`: when the person the run
 *   works for asked it to stop; null while nobody has.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(
    "alter table agent_runs add column stoppable boolean not null default false, add column stop_asked_at timestamp with time zone"
  );
  await knex.raw("alter table bot_routines add column run_stop_asked_at timestamp with time zone");
  await knex.raw("alter table app_jobs add column stop_asked_at timestamp with time zone");
};

exports.down = async function down(knex) {
  await knex.raw("alter table app_jobs drop column if exists stop_asked_at");
  await knex.raw("alter table bot_routines drop column if exists run_stop_asked_at");
  await knex.raw("alter table agent_runs drop column if exists stop_asked_at, drop column if exists stoppable");
};
