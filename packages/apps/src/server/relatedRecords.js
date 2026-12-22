import { isMultiple } from "../shared/multiple.js";
import { isFenced } from "./visitorAccess.js";

/**
 * A record's related records (D-130): the records of the home's tables that link to it, grouped by table and link
 * field, the first page of each with its count. A contact shows their to-dos, events, deals and pipeline details, and the
 * meetings whose link holding several names them among others (D-334). Each
 * group is one read through the gate, so a visitor's fence holds and the cost follows the tables that link here, never
 * how many records do.
 * @param {object} dependencies the data gate's own reads
 * @param {Function} dependencies.tableAs the gate's table lookup that keeps to private tables (D-138)
 * @param {Function} dependencies.canRead whether a ctx may read a table's records
 * @param {Function} dependencies.read
 */
export function createRelatedRecords({ tableAs, canRead, read }) {
  /**
   * @param {object} ctx a gate ctx
   * @param {string} tableIdOrKey the record's table
   * @param {string} id the record
   * @param {{ size?: number }} [page] how many of each group (default 10)
   */
  async function related(ctx, tableIdOrKey, id, { size = 10 } = {}) {
    const { table, tables } = await tableAs(ctx, tableIdOrKey);
    // Only the tables they may read (D-138): a private table's records linking here stay out of sight.
    const linking = tables.filter((entry) => !entry.obsolete && entry.fields.some((field) => !field.obsolete && field.type === "link" && field.options?.target === table.id));
    const readable = (await Promise.all(linking.map(async (other) => ((await canRead(ctx, other)) ? other : null)))).filter(Boolean);
    // A visitor's (D-66): only the tables their app lets them list, by a link they may read; the rest stay out of sight
    // as a private table's do, never refusing the whole answer.
    const listed = ({ other, field }) => {
      if (!isFenced(ctx)) return true;
      const entry = ctx.access?.tables?.get(other.id);
      return Boolean(entry?.can.has("list") && entry.read.has(field.id));
    };
    const links = readable.flatMap((other) => other.fields
      .filter((field) => !field.obsolete && field.type === "link" && field.options?.target === table.id)
      .map((field) => ({ other, field })))
      .filter(listed);
    // Each group's read, all started together: none waits for another.
    const found = await Promise.all(links.map(({ other, field }) => {
      const plan = isMultiple(field) ? { kind: "has", field: { name: field.id }, value: "record" } : { kind: "compare", op: "=", field: { name: field.id }, value: "record" };
      const where = { plan, variables: { record: "string" }, values: { record: String(id) } };
      return read(ctx, other.id, { where, page: { size } });
    }));
    return links.flatMap(({ other, field }, index) => (!found[index].total ? [] : [{
      table: { id: other.id, key: other.key, label: other.label, titleFieldId: other.titleFieldId },
      field: { id: field.id, key: field.key, label: field.label },
      extension: field.options.unique === true,
      total: found[index].total,
      records: found[index].records
    }]));
  }

  return Object.freeze({
    related
  });
}
