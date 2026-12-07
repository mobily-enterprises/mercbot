/**
 * A chat's computer's starts (D-280, the owner, 7 Dec 2026): each start of a computer from asleep, on whichever server
 * runs it, with the phase it's in, each phase's moment, whether it was cold, how long it took and how it ended. The live
 * view shows the phase and the time since the start began from it, on any server; the time a start is expected to take
 * is measured from the recent ones; and a start is claimed here, so a computer has one start under way across servers
 * and a Retry is taken once.
 * - computer_starts: one row a start, its chat's (conversation_id), going with it (ON DELETE CASCADE).
 *   - phase: the phase it's in (or ended in): waking, sandbox, desktop or tools; phases: [{ phase, ms }], each phase's
 *     moment in milliseconds after the start began, in order.
 *   - cold: its server had to load the computer's toolbox first (its first start since that server started).
 *   - ended_at, outcome (started, failed, retried or abandoned), duration_ms and error once it ended; retry_claimed_at
 *     once a person's Retry took it.
 *   - At most one start of a computer is under way (ux_computer_starts_running), which is its claim across servers.
 *
 * A new table: nothing reads or writes it before this release, so it only adds (expand).
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE computer_starts (
      id bigserial PRIMARY KEY,
      conversation_id bigint NOT NULL,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      server_id character varying(200) NOT NULL,
      cold boolean NOT NULL,
      phase character varying(20) DEFAULT 'waking' NOT NULL,
      phases jsonb DEFAULT '[]'::jsonb NOT NULL,
      started_at timestamp with time zone NOT NULL,
      ended_at timestamp with time zone,
      outcome character varying(20),
      duration_ms integer,
      error text DEFAULT '' NOT NULL,
      retry_claimed_at timestamp with time zone,
      CONSTRAINT computer_starts_conversation_foreign FOREIGN KEY (conversation_id, workspace_id)
        REFERENCES conversations (id, workspace_id) ON DELETE CASCADE,
      CONSTRAINT computer_starts_outcome CHECK (outcome IN ('started', 'failed', 'retried', 'abandoned')),
      CONSTRAINT computer_starts_ended CHECK ((ended_at IS NULL) = (outcome IS NULL))
    );
    -- One start of a computer under way, whichever server runs it: a second insert while one is fails.
    CREATE UNIQUE INDEX ux_computer_starts_running ON computer_starts (conversation_id) WHERE ended_at IS NULL;
    -- A computer's latest start, for its live view.
    CREATE INDEX ix_computer_starts_conversation ON computer_starts (conversation_id, id);
    -- The recent starts that started, cold or warm, newest first: what a start is expected to take.
    CREATE INDEX ix_computer_starts_measured ON computer_starts (cold, ended_at) WHERE outcome = 'started';
    CREATE INDEX ix_computer_starts_workspace ON computer_starts (workspace_id);
    -- A server's starts still under way, ended as it restarts.
    CREATE INDEX ix_computer_starts_server_running ON computer_starts (server_id) WHERE ended_at IS NULL;
  `);
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS computer_starts");
};
