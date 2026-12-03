/**
 * The apps' reads that grow with a home's history, or with every home's rows, by an index each (the data pass):
 * - audit_events (workspace_id, id DESC): the home's Activity, newest first a page at a time (auditReads.js activity).
 *   No index led with the home in id order, so its newest 50 read the home's whole history, or every home's entries
 *   newer than its own.
 * - audit_events (workspace_id, table_id, id DESC): the Activity of one table, newest first; the record index
 *   (workspace_id, table_id, record_id, id DESC) orders by id only within one record.
 * - app_fields (workspace_id): a home's fields (tables.js loadTables, each time a server's cached tables go), which only
 *   the table's index (table_id) reached, so every home's fields were read.
 * Built CONCURRENTLY, outside a transaction, so the tables keep taking writes while they build. Only adds (expand).
 */
const INDEXES = Object.freeze([
  ["ix_audit_events_home", "audit_events (workspace_id, id DESC)"],
  ["ix_audit_events_table", "audit_events (workspace_id, table_id, id DESC)"],
  ["ix_app_fields_home", "app_fields (workspace_id)"]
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
