/**
 * The room an invitation into the home brings its person into (J10, packages/bots/src/server/roomInvites.js): one row
 * an invitation, naming the room it was sent from and who sent it. Inviting someone new from a room's "+" sends the
 * home's one invitation (JSKIT's workspace_invites, which is JSKIT's own table, so the room is kept here beside it
 * rather than as a column of it); once that invitation is accepted, the home's change of people adds them to the room
 * as the inviter's Invite would, and the row goes. A row goes with its home, its room, its invitation or its inviter.
 *
 * Only adds (expand): a new table, which the release before never reads.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE chat_invites (
      id bigserial PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      conversation_id bigint NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
      invite_id bigint NOT NULL REFERENCES workspace_invites (id) ON DELETE CASCADE,
      invited_by bigint NOT NULL REFERENCES users (id) ON DELETE CASCADE,
      created_at timestamp with time zone NOT NULL DEFAULT now(),
      CONSTRAINT chat_invites_invite_unique UNIQUE (workspace_id, invite_id)
    )
  `);
  await knex.raw("CREATE INDEX chat_invites_conversation_id_index ON chat_invites (conversation_id)");
  await knex.raw("CREATE INDEX chat_invites_invite_id_index ON chat_invites (invite_id)");
  await knex.raw("CREATE INDEX chat_invites_invited_by_index ON chat_invites (invited_by)");
};

exports.down = async function down(knex) {
  await knex.raw("DROP TABLE IF EXISTS chat_invites");
};
