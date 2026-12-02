/**
 * Finished goals are kept (Q13), and the agent engine indexes only each seat's open goal (`ux_agent_goals_open`), so a
 * bot's seat deleted (a bot taken out of a chat, a chat deleted) or a bot deleted, whose goals go with it (ON DELETE
 * CASCADE), read every goal of every home. Each is looked up by an index of its own:
 * - agent_goals.conversation_id: the goal's bot's seat (chat_bots, D-112).
 * - agent_goals.bot_id: its bot.
 * Built CONCURRENTLY, outside a transaction, so the table keeps taking writes while they build. Only adds (expand).
 */
const INDEXES = Object.freeze([
  ["ix_agent_goals_conversation", "agent_goals (conversation_id)"],
  ["ix_agent_goals_bot", "agent_goals (bot_id)"]
]);

/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  // One statement each: CREATE INDEX CONCURRENTLY can't share a statement, nor run in a transaction.
  for (const [name, on] of INDEXES) await knex.raw(`CREATE INDEX CONCURRENTLY IF NOT EXISTS ${name} ON ${on}`);
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  for (const [name] of [...INDEXES].reverse()) await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${name}`);
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
