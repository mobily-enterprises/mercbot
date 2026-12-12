import { passedOn } from "@jskit-ai/resource-runtime/server";

// The home's people as Connect apps reads them (D-93, appPeople.js): workspaces.memberships' reports its own lists can't
// answer without reading every member of the home.

/**
 * The first `limit` of a home's active members by user id, and how many it has: the page in one statement answering at
 * most `limit` rows, and the count in a second only when the page is full, whatever the home's size.
 * @param {import("@jskit-ai/workspaces-core/server/types").WorkspaceMembershipsRepository} memberships workspaces.memberships
 * @param {string} homeId
 * @param {number} limit
 * @param {object} options
 * @returns {Promise<{ ids: string[], total: number }>}
 */
// Knex: report - the home's first active memberships by user id, and their count, rooted at the memberships' join source
// (uq_workspace_memberships_workspace_user leads with the home)
export async function firstMembers(memberships, homeId, limit, options) {
  const members = () => memberships.joinSource(
    { alias: "m", filters: { workspace: String(homeId), status: "active" }, columns: ["userId"] },
    passedOn(options)
  );
  const first = await members();
  const rows = await first.query.select({ userId: first.column("userId") }).orderBy(first.column("userId")).limit(limit);
  const ids = rows.map((row) => String(row.userId));
  if (ids.length < limit) return { ids, total: ids.length };
  const [{ total }] = await (await members()).query.count({ total: "*" });
  return { ids, total: Number(total) };
}
