import { passedOn } from "@jskit-ai/resource-runtime/server";
import { likeLiteral } from "@local/account/like-literal";

// connector_apps' reports the resource can't express (D-34, D-265): the registrations whose actions Connect apps' switches
// show.

/**
 * Every other app's one registration and, of each app reached at people's own addresses (`addressApps`, D-265), the
 * first registration that listed its actions, as `{ pluginId, tools }` in id order: one statement whatever the number of
 * addresses, each such app's first found by the table's own order.
 * @param {any} connectorApps the connector_apps handle
 * @param {string[]} addressApps
 * @param {object} options
 * @returns {Promise<Array<{ pluginId: string, tools: Array<object> }>>}
 */
// Knex: report - one row an app, each address app's by a subquery that stops at its first match (connector_apps_pkey)
export async function storedRegistrations(connectorApps, addressApps, options) {
  const column = (field, alias = "stored") => connectorApps.column(field, alias);
  const firsts = [];
  for (const [index, app] of addressApps.entries()) {
    const alias = `first${index}`;
    const { query } = await connectorApps.scopedQuery({ alias }, passedOn(options));
    firsts.push(query.select(column("id", alias))
      .where(column("pluginId", alias), "like", `${likeLiteral(app)}@%`)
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
