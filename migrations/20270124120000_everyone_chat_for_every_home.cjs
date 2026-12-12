/**
 * Every home has its everyone chat, its default room (D-294, amending D-112): until now it was made only when an owner
 * or admin answered "Me and other people" in the welcome chat, so most homes have none. From this release the welcome
 * makes it (onboarding.welcome), and this gives one to each home that is past its welcome, as records.chats
 * makeEveryoneChat makes it: Public, `everyone`, titled with the home's name (cut to 80 characters, "Everyone" for a
 * home with none), made by the home's owner while they're in it, with every active member and the main bot in it
 * (position 0, reading the chat from its start, added by the same owner), no leader chosen.
 *
 * Only a home with its main bot (not archived): the main bot is made with a home's first welcome (or its first need of
 * a Builder, D-169), and it is the bot the chat holds. A home without one hasn't had its welcome yet, which makes the
 * chat then; making it here would put a chat in its first person's list before their welcome, and the page makes the
 * welcome only while the person has no chat but the everyone one.
 *
 * The question it replaces is gone: a welcome chat waiting at it ("people-offer", or its card at "home-people") moves
 * on to "about", where the script carries on.
 *
 * Only adds (expand): rows the release before already reads and keeps (the everyone chat is D-112's), one statement
 * that skips a home that has its everyone chat (ux_conversations_everyone), so a run this migration didn't finish runs
 * again as it would have, and running it again changes nothing; on an empty database it makes nothing.
 * @param {import('knex').Knex} knex
 */
exports.up = async function up(knex) {
  await knex.raw(EVERYONE_CHATS);
  await knex.raw("UPDATE conversations SET onboarding_step = 'about' WHERE onboarding_step IN ('people-offer', 'home-people')");
};

const EVERYONE_CHATS = String.raw`
WITH homes AS (
  SELECT
    w.id AS workspace_id,
    nullif(btrim(left(coalesce(nullif(w.name, ''), 'Everyone'), 80)), '') AS title,
    (SELECT m.user_id FROM workspace_memberships m
      WHERE m.workspace_id = w.id AND m.user_id = w.owner_user_id AND m.status = 'active') AS made_by
  FROM workspaces w
  WHERE w.deleted_at IS NULL
    AND EXISTS (SELECT 1 FROM bots b WHERE b.workspace_id = w.id AND b.is_main AND b.archived_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM conversations c WHERE c.workspace_id = w.id AND c.everyone)
),
made AS (
  INSERT INTO conversations (workspace_id, kind, everyone, title, made_by)
  SELECT workspace_id, 'public', true, title, made_by FROM homes ORDER BY workspace_id
  ON CONFLICT (workspace_id) WHERE everyone DO NOTHING
  RETURNING id, workspace_id, made_by
),
seated AS (
  INSERT INTO chat_people (conversation_id, workspace_id, user_id, added_by)
  SELECT made.id, made.workspace_id, m.user_id, made.made_by
  FROM made JOIN workspace_memberships m ON m.workspace_id = made.workspace_id AND m.status = 'active'
  ON CONFLICT (conversation_id, workspace_id, user_id) DO NOTHING
)
INSERT INTO chat_bots (conversation_id, workspace_id, bot_id, added_by, "position", reads_from_message_id)
SELECT made.id, made.workspace_id, main.id, made.made_by, 0, NULL
FROM made
CROSS JOIN LATERAL (
  SELECT b.id FROM bots b
  WHERE b.workspace_id = made.workspace_id AND b.is_main AND b.archived_at IS NULL
  ORDER BY b.id LIMIT 1
) main
ON CONFLICT (conversation_id, workspace_id, bot_id) DO NOTHING
`;

// The everyone chats stay: they are their homes' own from the moment they're made, and the release before reads them.
exports.down = async function down() {};
