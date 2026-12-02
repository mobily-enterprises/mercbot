/**
 * A computer is its chat's (D-197): one per chat, run by the chat's leader, kept with the chat. Version zero (the owner,
 * 2 Dec 2026): today's per-bot computers are ported here and their tables go, with no code kept for them.
 * - chat_computers: which server runs a chat's computer, its state, who has control of it.
 * - chat_browser_state: the chat's computer's saved browser, ported from the chat's bot whose computer was used last
 *   (its profile or snapshot saved last); its files are copied to rooms/<chat id>/ before this runs.
 * - chat_computer_tickets: one-time tickets for the chat's computer's screen.
 * - conversations.lead_chat_bot_id: the bot in the chat chosen to lead it, which alone uses its computer and runs its
 *   routines; none chosen, or the one chosen gone (SET NULL), and the first bot in the chat that isn't archived leads.
 *   Every routine of another bot moves to that leader. A routine whose chat has no bot left waits there, paused, for
 *   the next bot that joins (`bot_routines.conversation_id`, set only while it has no bot: one of the two is set).
 * - media_checks: a queued screenshot check names its computer's chat.
 * - bot_computers, bot_browser_state and computer_tickets are dropped.
 * Each new row goes with its chat, and its chat with its home.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(`
    CREATE TABLE chat_computers (
      conversation_id bigint PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      server_id character varying(200) NOT NULL,
      state character varying(20) DEFAULT 'asleep' NOT NULL,
      url text DEFAULT '' NOT NULL,
      error text DEFAULT '' NOT NULL,
      updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
      controlled_by bigint REFERENCES users (id) ON DELETE SET NULL,
      controlled_at timestamp with time zone,
      CONSTRAINT chat_computers_conversation_foreign FOREIGN KEY (conversation_id, workspace_id)
        REFERENCES conversations (id, workspace_id) ON DELETE CASCADE
    );
    CREATE INDEX ix_chat_computers_workspace ON chat_computers (workspace_id);
    CREATE INDEX ix_chat_computers_server ON chat_computers (server_id);

    CREATE TABLE chat_browser_state (
      conversation_id bigint PRIMARY KEY,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      profile_saved_at timestamp with time zone,
      cookies_saved_at timestamp with time zone,
      url text DEFAULT '' NOT NULL,
      profile_file character varying(80),
      profile_sha256 character varying(64),
      profile_bytes bigint,
      cookies_sha256 character varying(64),
      sign_ins jsonb DEFAULT '[]'::jsonb NOT NULL,
      CONSTRAINT chat_browser_state_conversation_foreign FOREIGN KEY (conversation_id, workspace_id)
        REFERENCES conversations (id, workspace_id) ON DELETE CASCADE
    );
    CREATE INDEX ix_chat_browser_state_workspace ON chat_browser_state (workspace_id);

    CREATE TABLE chat_computer_tickets (
      ticket character varying(64) PRIMARY KEY,
      conversation_id bigint NOT NULL,
      workspace_id bigint NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
      expires_at timestamp with time zone NOT NULL,
      CONSTRAINT chat_computer_tickets_conversation_foreign FOREIGN KEY (conversation_id, workspace_id)
        REFERENCES conversations (id, workspace_id) ON DELETE CASCADE
    );
    CREATE INDEX ix_chat_computer_tickets_workspace ON chat_computer_tickets (workspace_id);
    CREATE INDEX ix_chat_computer_tickets_conversation ON chat_computer_tickets (conversation_id);

    -- A chat's leader is one of its own seats: the seat and its chat together, which chat_bots keeps unique.
    ALTER TABLE chat_bots ADD CONSTRAINT chat_bots_seat_chat_unique UNIQUE (id, conversation_id);
    ALTER TABLE conversations ADD COLUMN lead_chat_bot_id bigint,
      ADD CONSTRAINT conversations_lead_seat_foreign FOREIGN KEY (lead_chat_bot_id, id)
        REFERENCES chat_bots (id, conversation_id) ON DELETE SET NULL (lead_chat_bot_id);
    -- Every seat deleted looks up the chats it led (ON DELETE SET NULL): by this index, never a scan of every chat.
    CREATE INDEX ix_conversations_lead ON conversations (lead_chat_bot_id) WHERE lead_chat_bot_id IS NOT NULL;

    INSERT INTO chat_browser_state (conversation_id, workspace_id, profile_saved_at, cookies_saved_at, url, profile_file,
      profile_sha256, profile_bytes, cookies_sha256, sign_ins)
    SELECT DISTINCT ON (seat.conversation_id) seat.conversation_id, seat.workspace_id, saved.profile_saved_at,
      saved.cookies_saved_at, saved.url, saved.profile_file, saved.profile_sha256, saved.profile_bytes, saved.cookies_sha256,
      saved.sign_ins
    FROM bot_browser_state AS saved JOIN chat_bots AS seat ON seat.id = saved.chat_bot_id
    ORDER BY seat.conversation_id,
      greatest(coalesce(saved.profile_saved_at, '-infinity'), coalesce(saved.cookies_saved_at, '-infinity')) DESC,
      saved.chat_bot_id DESC;

    UPDATE bot_routines AS routine SET chat_bot_id = leader.id
    FROM chat_bots AS seat
    CROSS JOIN LATERAL (
      SELECT first.id FROM chat_bots AS first JOIN bots ON bots.id = first.bot_id
      WHERE first.conversation_id = seat.conversation_id AND bots.archived_at IS NULL
      ORDER BY first.position, first.id LIMIT 1
    ) AS leader
    WHERE routine.chat_bot_id = seat.id AND leader.id <> seat.id;

    ALTER TABLE bot_routines ALTER COLUMN chat_bot_id DROP NOT NULL, ADD COLUMN conversation_id bigint,
      ADD CONSTRAINT bot_routines_waiting_chat_foreign FOREIGN KEY (conversation_id, workspace_id)
        REFERENCES conversations (id, workspace_id) ON DELETE CASCADE,
      ADD CONSTRAINT bot_routines_one_place CHECK (num_nonnulls(chat_bot_id, conversation_id) = 1);
    CREATE INDEX ix_bot_routines_waiting ON bot_routines (conversation_id) WHERE conversation_id IS NOT NULL;

    UPDATE media_checks AS checked SET conversation_id = seat.conversation_id, chat_bot_id = NULL
    FROM chat_bots AS seat
    WHERE checked.origin = 'screenshot' AND checked.chat_bot_id = seat.id;

    DROP TABLE computer_tickets;
    DROP TABLE bot_browser_state;
    DROP TABLE bot_computers;
  `);
};

exports.contracts =
  "Version zero (the owner, 2 Dec 2026): no code is kept for old data, so the per-bot computers' tables are ported into " +
  "the chats' and dropped in this release; their saved browsers' files are copied to rooms/<chat id>/ before it runs. " +
  "It can't be rolled back.";

exports.down = async function down() {
  throw new Error("Computers are their chats' (D-197) can't be rolled back: the per-bot computers' tables are gone.");
};
