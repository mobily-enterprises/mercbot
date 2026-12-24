/**
 * The old Calendar's scripts saved each calendar's Google channel token (the secret Google sends back with each live
 * notice) and its sync positions in its own table, cal_calendars, and the records' history (audit_events) kept every
 * value they wrote, in their create and update entries, which the home's people read in a record's Activity. The
 * Calendar's upgrade old-calendars-secrets empties the fields themselves (D-169); this blanks, once, what the history kept
 * of them: in every home, each entry of a cal_calendars table that holds a value for its channel_token, sync_token or
 * page_token field has that field's change made [null, null], so the entry still says the field changed, never what it
 * held. Every other field and entry stays as it was. One statement a home's table, each along ix_audit_events_record,
 * so no statement holds more than one Calendar's history. Running it again changes nothing more.
 */

const TABLE = "cal_calendars";
const SECRETS = Object.freeze(["channel_token", "sync_token", "page_token"]);
const BLANK = "[null, null]";

/** Every home's cal_calendars table with the ids of its secret fields, put away ones too, in one read. */
async function calendarTables(knex) {
  const { rows } = await knex.raw(`
    select t.workspace_id, t.id as table_id, array_agg(f.id order by f.id) as field_ids
    from app_tables t join app_fields f on f.table_id = t.id
    where t.key = ? and f.key in (${SECRETS.map(() => "?").join(", ")})
    group by t.workspace_id, t.id
    order by t.workspace_id, t.id`, [TABLE, ...SECRETS]);
  return rows;
}

/** Blanks the secret fields' values in one table's history entries that still hold one. */
async function blankHistory(knex, { workspace_id: workspaceId, table_id: tableId, field_ids: fieldIds }) {
  const blanked = fieldIds.reduce((changes) => `jsonb_set(${changes}, array[?]::text[], '${BLANK}'::jsonb, false)`, "changes");
  const holds = fieldIds.map(() => `coalesce(changes -> ?, '${BLANK}'::jsonb) <> '${BLANK}'::jsonb`).join(" or ");
  const { rowCount } = await knex.raw(
    `update audit_events set changes = ${blanked} where workspace_id = ? and table_id = ? and (${holds})`,
    [...fieldIds, workspaceId, tableId, ...fieldIds]
  );
  return rowCount;
}

exports.up = async function up(knex) {
  let entries = 0;
  for (const table of await calendarTables(knex)) entries += await blankHistory(knex, table);
  if (entries) process.stdout.write(`Old calendars' secrets: ${entries} history entries blanked.\n`);
};

/** Nothing to put back: the values are gone on purpose. */
exports.down = async function down() {};

// Each home's table on its own statement, never one long transaction over the whole trail.
exports.config = { transaction: false };

// It changes rows a migration otherwise only adds to: the history's values of three fields of the old Calendar, which no
// release reads but to show them (a record's Activity), so blanking them breaks nothing the release before runs.
exports.contracts = "Blanks the values the old Calendar's cal_calendars channel_token, sync_token and page_token fields kept in the records' history (audit_events), a secret and sync positions no one should read; the entries stay, saying the field changed. It can't be rolled back.";
