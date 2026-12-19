/**
 * The apps' records of homes deleted before a home took them with it (D-314). The record store (any_records, any_links,
 * any_unique_keys, any_resource_configs with its field and relationship slots) keys a home only by its tenant, `ws:<id>`
 * and `ws:<id>:p:<copy>` for each practice copy, with no foreign key to workspaces, so a home that went left its rows.
 * This deletes, once, every tenant's rows whose home's row is gone: its records and links 1,000 a statement, then its
 * unique keys and slots, each statement on its own, so no transaction holds a gone home's rows long. A home whose row is
 * kept, marked deleted or not, keeps its rows. Running it again changes nothing.
 * @param {import('knex').Knex} knex
 */

const TABLES = Object.freeze(["any_records", "any_links", "any_unique_keys", "any_resource_configs"]);
// A home's tenant or its practice copy's, and the home's id in it, compared as a number, so home 1 is never home 10.
const TENANT_PATTERN = "^ws:[0-9]+(:p:.*)?$";
const TENANT_HOME = "^ws:([0-9]+)";
const BATCH = 1000;

/** Every tenant in the record store whose home has no row, in one read. */
async function goneTenants(knex) {
  const { rows } = await knex.raw(`
    select t.tenant_id from (${TABLES.map((table) => `select tenant_id from ${table}`).join(" union ")}) t
    where t.tenant_id ~ ? and not exists (select 1 from workspaces w where w.id = substring(t.tenant_id from ?)::bigint)
    order by t.tenant_id`, [TENANT_PATTERN, TENANT_HOME]);
  return rows.map((row) => row.tenant_id);
}

/** `tenant`'s records and links, BATCH a statement, then its unique keys and slots (field and relationship slots cascade). */
async function clearTenant(knex, tenant) {
  for (const table of ["any_records", "any_links"]) {
    let deleted = BATCH;
    while (deleted === BATCH) {
      deleted = await knex(table).whereIn("id", knex(table).select("id").where({ tenant_id: tenant }).limit(BATCH)).del();
    }
  }
  await knex("any_unique_keys").where({ tenant_id: tenant }).del();
  await knex("any_resource_configs").where({ tenant_id: tenant }).del();
}

exports.up = async function up(knex) {
  const tenants = await goneTenants(knex);
  for (const tenant of tenants) await clearTenant(knex, tenant);
  if (tenants.length) process.stdout.write(`Gone homes' records: ${tenants.length} record store tenants cleared.\n`);
};

/** Nothing to put back: the rows belonged to no home. */
exports.down = async function down() {};

// Each statement on its own: a large gone home's records go a batch at a time, never in one long transaction.
exports.config = { transaction: false };

// It deletes rows, which a migration otherwise never does: only rows of homes that no longer exist, which no home, and
// so no running release, reads (D-314).
exports.contracts = "Deletes the record store rows (records, links, unique keys, slots) of homes whose row is gone (D-314): no home, and so no running release, reads them. A home marked deleted keeps its rows. It can't be rolled back.";
