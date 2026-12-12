/**
 * An app's latest proposal to BotApps (D-300), which its details show for owners and admins each time it opens
 * (appProposals.js stateOf): by the app's index (ix_audit_events_app) the read walks every entry of the app newer than
 * that proposal, each record changed on its screens and each script run included, to find one. Partial, on the entries
 * that are proposals, by home and app newest first: the read's own `(changes ->> 'proposed') IS NOT NULL` implies it, so
 * the planner takes it, and the rest of the trail stays out of it.
 * Built CONCURRENTLY, outside a transaction, so the trail keeps taking writes while it builds. Only adds (expand).
 */
/** @param {import('knex').Knex} knex */
exports.up = async function up(knex) {
  await knex.raw(
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_audit_events_proposed ON audit_events (workspace_id, (via ->> 'appId'), id DESC) WHERE (changes ->> 'proposed') IS NOT NULL"
  );
};

/** @param {import('knex').Knex} knex */
exports.down = async function down(knex) {
  await knex.raw("DROP INDEX CONCURRENTLY IF EXISTS ix_audit_events_proposed");
};

// CREATE INDEX CONCURRENTLY can't run inside a transaction.
exports.config = { transaction: false };
