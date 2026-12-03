/**
 * The people each person blocked in a home (D-227, packages/bots/src/server/records/blockRepository.js): one row per
 * blocker and blocked person. Blocking keeps the blocked person from starting or writing in a direct chat with the
 * blocker, from reaching them with an "@" or a notification, and hides their messages on the blocker's screen. A row
 * goes with its home or either person.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE person_blocks (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      blocked_user_id bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      created_at timestamp with time zone NOT NULL DEFAULT now(),
      CONSTRAINT person_blocks_pair_unique UNIQUE (workspace_id, user_id, blocked_user_id),
      CONSTRAINT person_blocks_not_self CHECK (user_id <> blocked_user_id)
    )
  `);
  await knex.raw("CREATE INDEX person_blocks_blocked_index ON person_blocks (workspace_id, blocked_user_id)");
  await knex.raw("CREATE INDEX person_blocks_user_id_index ON person_blocks (user_id)");
  await knex.raw("CREATE INDEX person_blocks_blocked_user_id_index ON person_blocks (blocked_user_id)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS person_blocks");
};
