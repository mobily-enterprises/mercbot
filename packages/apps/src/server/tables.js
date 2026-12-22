// A home's tables and fields as the registry keeps them (D-35).
import { isLookup, lookupShows } from "../shared/lookups.js";

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceHandle} ResourceHandle */
/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */

/** A field record (the appFields handle's) as the registry hands it out. */
export const toField = (record) => ({
  id: record.id,
  tableId: record.tableId,
  key: record.key,
  label: record.label,
  type: record.type,
  options: record.options || {},
  position: record.position,
  obsolete: Boolean(record.obsoleteAt)
});

/**
 * A home's tables with their fields, obsolete ones included: two reads however many there are.
 * @param {{ appTables: ResourceHandle, appFields: ResourceHandle }} handles
 * @param {CallOptions} options the home's call options
 */
export async function loadTables({ appTables, appFields }, options) {
  const tables = await appTables.queryAll({ sort: ["createdAt"] }, options);
  const fields = await appFields.queryAll({ sort: ["position", "createdAt"] }, options);
  const byTable = Map.groupBy(fields, (field) => field.tableId);
  const loaded = tables.map((record) => ({
    id: record.id,
    key: record.key,
    label: record.label,
    titleFieldId: record.titleFieldId,
    access: record.access ?? null,
    // A repeating table's repeat (D-334, shared/repeats.js), by field ids; a table without one has none.
    ...(record.options?.repeat ? { repeat: record.options.repeat } : {}),
    options: record.options ?? {}, // its own options (D-334), none for a table stored before them
    obsolete: Boolean(record.obsoleteAt),
    fields: (byTable.get(record.id) || []).map(toField)
  }));
  // A lookup (D-334) shows as the field it reads at last (`shows`), worked out from the tables as they are now, so a
  // screen, a tryout or a formula shows its values by their own type.
  for (const table of loaded) {
    const shown = (field) => ({ ...field, options: { ...field.options, shows: lookupShows(loaded, table, field) } });
    table.fields = table.fields.map((field) => (isLookup(field) ? shown(field) : field));
  }
  return loaded;
}
