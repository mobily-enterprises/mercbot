/**
 * A multiple select keeps a list (D-283, amended 2026-12-16): every app version saved before (live, draft and older,
 * views too, all in app_versions) whose multiple select kept what's ticked as text joined by commas, and read it with
 * `state.x.split(",")`, is rewritten by the one rewrite the platform has (packages/apps/src/server/listSelects.js):
 * the screen value declared a list, `state.x.split(",")` read as `state.x`, `state.x == ""` as `size(state.x) == 0`.
 * A value read any other way is left as it was (the select still keeps text there, as before) and counted. Running it
 * again changes nothing.
 *
 * Changes rows (a data backfill), never the schema, and nothing is taken away. Safe on a live table: the versions to
 * look at are found in one read, then rewritten 50 at a time, each row on its own, outside one long transaction, and
 * only if it is still as read, so a draft saved meanwhile is never overwritten. Its down leaves them as they are now.
 * @param {import('knex').Knex} knex
 */
const BATCH = 50;

exports.up = async function up(knex) {
  const { listSelects } = await import("@local/apps/server/listSelects");
  const ids = (await knex("app_versions").select("id").whereRaw("definition::text like ?", ['%"multiple": true%']).orderBy("id")).map((row) => row.id);
  const counted = { versions: 0, values: 0, left: 0 };
  for (let at = 0; at < ids.length; at += BATCH) {
    const rows = await knex("app_versions").select("id", "definition").whereIn("id", ids.slice(at, at + BATCH)).orderBy("id");
    for (const row of rows) {
      const { definition, changed, left } = listSelects(row.definition);
      counted.left += left;
      if (!changed) continue;
      const updated = await knex("app_versions")
        .where({ id: row.id })
        .whereRaw("definition = ?::jsonb", [JSON.stringify(row.definition)])
        .update({ definition: JSON.stringify(definition) });
      if (!updated) continue;
      counted.versions += 1;
      counted.values += changed;
    }
  }
  if (counted.versions || counted.left) {
    process.stdout.write(
      `Multiple selects keep lists: ${counted.values} screen values in ${counted.versions} app versions rewritten; ${counted.left} read another way left as they were.\n`
    );
  }
};

exports.down = async function down() {};

// Each version is rewritten on its own, so no lock on app_versions outlives one row's update.
exports.config = { transaction: false };
