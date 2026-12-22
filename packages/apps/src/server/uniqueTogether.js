// readable-check: allow no-transaction-reader - infrastructure: fields unique together are locked and read in the AnyAPI write's own transaction (the audit_events handle's), as the data gate writes a home's runtime tables, which no table resource describes
import { PAGE_MAX } from "../shared/index.js";
import { CASELESS_TYPES } from "../shared/fieldChecks.js";
import { ownerFieldOf } from "../shared/tableAccess.js";
import { togetherPart, togetherWords, uniqueTogetherOf } from "../shared/uniqueTogether.js";
import { lockValues } from "./anyapi.js";
import { GateError } from "./validate.js";

// Fields unique together (D-334, shared/uniqueTogether.js), kept by the data gate. The record store's own unique keys
// take one field each, so a table's lists are kept here instead: in the write's own transaction, a lock on each list's
// values the write gives (lockValues), then a read for a live record already holding them, so of two saves of the same
// values at once the second waits for the first and then finds its record. Refused 409 in the list's own words.

/** The refusal of values a list's fields hold together on another live record. */
export const togetherTaken = (fields) =>
  new GateError(409, `${togetherWords(fields)}: another record already has these together, and each record's must be different.`, {
    code: "apps_unique_together_taken",
    params: { fields: togetherWords(fields) }
  });

/**
 * A row's values in one list as they are compared, as one text, or null when any is empty (it never counts); on a
 * personal table its owner's first, so each person's are their own (D-145).
 */
function keyOf(table, fields, row) {
  const owner = ownerFieldOf(table);
  const parts = fields.map((field) => togetherPart(field, row?.[field.id]));
  if (parts.includes(null)) return null;
  return JSON.stringify(owner ? [String(row?.[owner.id] ?? ""), ...parts] : parts);
}

/** A where plan for the live records holding any of `keyed` (rows by their key) in a list's fields, and its values. */
function holdingAny(table, fields, keyed) {
  const owner = ownerFieldOf(table);
  const variables = {};
  const values = {};
  const items = keyed.map(([, row], index) => {
    const parts = [...(owner ? [owner] : []), ...fields].map((field, place) => {
      const name = `v${index}_${place}`;
      variables[name] = "dyn";
      const part = togetherPart(field, row[field.id]) ?? "";
      values[name] = ["number", "money"].includes(field.type) ? Number(part) : part;
      const compared = { name: field.id, lower: CASELESS_TYPES.has(field.type) };
      const equal = { kind: "compare", op: "=", field: compared, value: name };
      // An empty number reads as 0 where a record's filter compares it (sqlPlan), and here an empty one never counts.
      const filled = { kind: "compare", op: "<>", field: { name: field.id, lower: false }, value: "\"\"" };
      return ["number", "money"].includes(field.type) ? { kind: "and", items: [equal, filled] } : equal;
    });
    return { kind: "and", items: parts };
  });
  return { plan: { kind: "or", items }, variables, values };
}

/**
 * Records' values in `table`'s lists (a save's record, an import's rows, a file's changes), told row by row before they
 * are written, as uniqueTakenIn tells unique fields (recordChecks.js): each list's values at most once among them, and
 * none a live record holds already. Answers each row that can't go in, by its index, with its refusal: one read per list
 * and PAGE_MAX rows, whatever the rows, in `txOptions`' transaction when given. Rows changing records give them as stored
 * in `before`, by index: a record among them isn't another record holding its values, and of two rows giving the same,
 * the one whose record holds them already keeps them. With `lock` (the home's, or its practice copy's, name) and
 * `txOptions`, each list's values the rows give are locked first until the transaction ends (lockValues).
 * @param {object} api the home's record store, or its practice copy's
 * @param {{ id: string, fields: object[], options?: object }} table
 * @param {Array<Record<string, unknown>>} rows
 * @param {{ trx: any } | null} [txOptions]
 * @param {{ before?: object[], lock?: string | null }} [more]
 */
export async function togetherTakenIn(api, table, rows, txOptions = null, { before = [], lock = null } = {}) {
  const refused = [];
  const own = new Set(before.map((record) => String(record?.id)));
  for (const { fields } of uniqueTogetherOf(table)) {
    const firstRow = new Map();
    for (const [index, row] of rows.entries()) {
      const key = keyOf(table, fields, row);
      if (key === null) continue;
      if (!firstRow.has(key)) {
        firstRow.set(key, index);
        continue;
      }
      const keeps = before[index] ? keyOf(table, fields, before[index]) === key : false;
      refused.push({ index: keeps ? firstRow.get(key) : index, error: togetherTaken(fields) });
      if (keeps) firstRow.set(key, index);
    }
    const keyed = [...firstRow].map(([key, index]) => [key, rows[index]]);
    const named = `apps-unique-together:${lock}:${table.id}:${fields.map((field) => field.id).join(",")}`;
    if (lock && txOptions) await lockValues(txOptions.trx, keyed.map(([key]) => `${named}:${key}`));
    for (let start = 0; start < keyed.length; start += PAGE_MAX) {
      const batch = keyed.slice(start, start + PAGE_MAX);
      const params = { queryParams: { page: { size: batch.length } }, ...(txOptions ? { transaction: txOptions.trx } : {}) };
      const found = await api.resources[table.id].query(params, { where: holdingAny(table, fields, batch) });
      for (const record of found.data.filter((entry) => !own.has(String(entry.id)))) {
        const index = firstRow.get(keyOf(table, fields, record));
        if (index !== undefined) refused.push({ index, error: togetherTaken(fields) });
      }
    }
  }
  return refused.sort((a, b) => a.index - b.index);
}
