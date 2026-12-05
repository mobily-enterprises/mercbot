import { passedOn } from "@jskit-ai/resource-runtime/server";

// connector_apps' reports the resource can't express (D-34, D-265): the registrations whose actions Connect apps' switches
// show.

/**
 * Every other app's one registration and, of each app reached at people's own addresses (D-265), the first of a home's
 * own registrations that listed its actions (`homeKeys`: by app, the registration keys of the addresses the home's
 * accounts are at), as `{ pluginId, tools }` in id order: one statement whatever the number of registrations, each such
 * app's first found by the table's own order. Another home's registrations are never read: an app with no key of the
 * home's has no row.
 * @param {any} connectorApps the connector_apps handle
 * @param {Map<string, string[]>} homeKeys
 * @param {object} options
 * @returns {Promise<Array<{ pluginId: string, tools: Array<object> }>>}
 */
// Knex: report - one row an app, each address app's by a subquery that stops at its first match (connector_apps_pkey)
export async function storedRegistrations(connectorApps, homeKeys, options) {
  const column = (field, alias = "stored") => connectorApps.column(field, alias);
  const firsts = [];
  for (const [index, keys] of [...homeKeys.values()].entries()) {
    const alias = `first${index}`;
    const { query } = await connectorApps.scopedQuery({ alias }, passedOn(options));
    firsts.push(query.select(column("id", alias))
      .whereIn(column("pluginId", alias), keys)
      .whereRaw("jsonb_array_length(??) > 0", [column("tools", alias)])
      .orderBy(column("id", alias))
      .limit(1));
  }
  const { query } = await connectorApps.scopedQuery({ alias: "stored" }, passedOn(options));
  return query
    .where((stored) => {
      stored.whereNot(column("pluginId"), "like", "%@%");
      for (const first of firsts) stored.orWhereIn(column("id"), first);
    })
    .orderBy(column("id"))
    .select({ pluginId: column("pluginId"), tools: column("tools") });
}
