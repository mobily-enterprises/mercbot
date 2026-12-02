/**
 * The foreign keys an ordinary action looks up by, indexed. A row deleted makes PostgreSQL find every row naming it
 * (ON DELETE CASCADE or SET NULL), and it indexes a foreign key's column only when a migration does: without these, each
 * look-up read the whole table, in every home. app_jobs and bot_requests keep their history (nothing clears them), so
 * that grew with every job and request ever made, and a chat deleted with its requests read bot_requests once per
 * request (each one's `parent_id`).
 * - app_jobs: by its bot's seat (a bot taken out of a chat, a chat deleted), its bot (a bot deleted) and its watch (a
 *   watch deleted, which keeps the jobs it ran).
 * - bot_requests: by the seat that asked (a bot taken out, a chat deleted), the bot asked (a bot deleted) and the request
 *   it came from (any request deleted).
 * - chat_people: by its sidebar section (a section deleted puts its chats back in the list).
 * Built CONCURRENTLY, outside a transaction, so the tables keep taking writes while they build. Only adds (expand).
 * @param {import('knex').Knex} knex
 */
const INDEXES = Object.freeze([
  ["ix_app_jobs_chat_bot", "app_jobs (chat_bot_id) WHERE chat_bot_id IS NOT NULL"],
  ["ix_app_jobs_bot", "app_jobs (bot_id)"],
  ["ix_app_jobs_watch", "app_jobs (watch_id) WHERE watch_id IS NOT NULL"],
  ["ix_bot_requests_from_chat_bot", "bot_requests (from_chat_bot_id)"],
  ["ix_bot_requests_to_bot", "bot_requests (to_bot_id)"],
  ["ix_bot_requests_parent", "bot_requests (parent_id) WHERE parent_id IS NOT NULL"],
  ["ix_chat_people_section", "chat_people (section_id) WHERE section_id IS NOT NULL"]
]);

exports.up = async function up(knex) {
  // One statement each: CREATE INDEX CONCURRENTLY can't share a statement, nor run in a transaction.
  for (const [name, on] of INDEXES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on}`);
};

exports.down = async function down(knex) {
  for (const [name] of [...INDEXES].reverse()) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
