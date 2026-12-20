// A sealed column of an owner's table (sealedValues.js), as the re-seal upkeep walks it (sealedUpkeep.js): the owner
// makes it with its own handle and system options, and adds it to the account's sealed values (`addColumn`), so only the
// owner reads and writes its table. A batch is one read of up to `size` rows after an id, in id order, and its re-sealed
// values one write, in a transaction that locks those rows and changes only the ones still holding what was read: a
// value someone saved meanwhile stays as they saved it.

/** The search entry each sealed column's table adds (`idAfter`): the rows after an id, which a pass walks forward by. */
export const SEALED_COLUMN_SEARCH = Object.freeze({
  idAfter: Object.freeze({ type: "id", actualField: "id", filterOperator: ">" })
});

/**
 * @param {object} column
 * @param {string} column.name its table and field, as the upkeep names it ("plugin_accounts.tokens")
 * @param {any} column.handle the owner's handle of the table, whose search entries include SEALED_COLUMN_SEARCH
 * @param {string} column.field the field holding the sealed value, or the object it's in (`inside`)
 * @param {string | null} [column.inside] the key of that object holding it ("target" of file_storage.move)
 * @param {string} column.place what its values are sealed for (sealedValues.js `seal`: "plugin_accounts:tokens")
 * @param {(record: Record<string, any>) => string} [column.rowOf] the name of the row a value is bound to: its id, unless
 *   the owner binds it to another key of the row that names it for good
 * @param {string[]} [column.fields] the other fields `rowOf` reads
 * @param {() => object} column.options the owner's options for reading and writing every row (its system context)
 * @returns {import("./types.js").SealedColumn}
 */
export function sealedColumn({ name, handle, field, inside = null, place, rowOf = (record) => String(record.id), fields = [], options }) {
  const valueOf = (record) => (inside ? record[field]?.[inside] : record[field]) ?? null;

  async function read(after, size) {
    const { records } = await handle.query(
      { filters: after ? { idAfter: after } : {}, fields: [field, ...fields], sort: ["id"], page: { size } },
      options()
    );
    return records.map((record) => ({ id: String(record.id), sealed: valueOf(record), place, row: rowOf(record) }));
  }

  async function write(changes) {
    if (!changes.length) return 0;
    const wanted = new Map(changes.map((change) => [String(change.id), change]));
    return handle.withTransaction(options(), async (txOptions) => {
      const locked = await handle.lockMany([...wanted.keys()], { ...txOptions, missing: "skip", fields: [field] });
      const patches = locked
        .filter((row) => JSON.stringify(valueOf(row)) === JSON.stringify(wanted.get(String(row.id)).was))
        .map((row) => {
          const { sealed } = wanted.get(String(row.id));
          return { id: String(row.id), [field]: inside ? { ...row[field], [inside]: sealed } : sealed };
        });
      if (!patches.length) return 0;
      return (await handle.patchMany(patches, { ...txOptions, missing: "skip", returning: "ids" })).length;
    });
  }

  return Object.freeze({
    name,
    read,
    write
  });
}
