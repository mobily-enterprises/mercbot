import { passedOn } from "@jskit-ai/resource-core/shared/callOptions";

/**
 * Where each of a batch of homes keeps its files, in every home the call's options reach (a system context's). A
 * home's storage row is keyed by its ownership field, which the handle's own reads keep hidden, so this is a report on
 * the feature's own table. A home without a row keeps its files on Mercbot's own volume.
 * @param {{ fileStorage: import("@jskit-ai/resource-runtime/server/types").ResourceHandle }} resources this feature's handles
 */
export function createFileStorageRepository({ fileStorage }) {
  const column = (field) => fileStorage.column(field, "f");

  /**
   * @param {string[]} workspaceIds
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<Map<string, string>>}
   */
  // Knex: report - each home's storage kind, for a batch of homes (ux_file_storage_key)
  async function kindsByHome(workspaceIds, options) {
    if (workspaceIds.length === 0) return new Map();
    const { query } = await fileStorage.scopedQuery({ alias: "f" }, passedOn(options));
    const rows = await query
      .whereIn(column("workspaceId"), workspaceIds.map(String))
      .select({ workspaceId: column("workspaceId"), kind: column("kind") });
    return new Map(rows.map((row) => [String(row.workspaceId), row.kind]));
  }

  /**
   * The storage rows of a batch of homes that a Google Drive account may hold: kept in one, or moving (into one, or
   * out of one), with their sealed settings and move, by home.
   * @param {string[]} workspaceIds
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<Map<string, { kind: string, settings: object, moveStatus: string | null, move: object | null }>>}
   */
  // Knex: report - each home's Drive or moving storage row, for a batch of homes (ux_file_storage_key)
  async function drivesByHome(workspaceIds, options) {
    if (workspaceIds.length === 0) return new Map();
    const { query } = await fileStorage.scopedQuery({ alias: "f" }, passedOn(options));
    const rows = await query
      .whereIn(column("workspaceId"), workspaceIds.map(String))
      .where((where) => where.where(column("kind"), "drive").orWhere(column("moveStatus"), "running"))
      .select({ workspaceId: column("workspaceId"), kind: column("kind"), settings: column("settings"), moveStatus: column("moveStatus"), move: column("move") });
    return new Map(rows.map(({ workspaceId, ...row }) => [String(workspaceId), row]));
  }

  /**
   * The storage rows of a batch of homes, kind and sealed settings by home: what a server's sweep of its working copies
   * compares their mounts with (D-317). A home without a row (deleted, or never off Mercbot's own storage) isn't there.
   * @param {string[]} workspaceIds
   * @param {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} options
   * @returns {Promise<Map<string, { kind: string, settings: object }>>}
   */
  // Knex: report - each home's storage choice, for a batch of homes (ux_file_storage_key)
  async function choicesByHome(workspaceIds, options) {
    if (workspaceIds.length === 0) return new Map();
    const { query } = await fileStorage.scopedQuery({ alias: "f" }, passedOn(options));
    const rows = await query
      .whereIn(column("workspaceId"), workspaceIds.map(String))
      .select({ workspaceId: column("workspaceId"), kind: column("kind"), settings: column("settings") });
    return new Map(rows.map(({ workspaceId, ...row }) => [String(workspaceId), row]));
  }

  return Object.freeze({
    kindsByHome,
    drivesByHome,
    choicesByHome
  });
}
