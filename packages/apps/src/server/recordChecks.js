// readable-check: allow no-transaction-reader - infrastructure: an upgrade's copy reports its taken unique values in the AnyAPI write's own transaction (the audit_events handle's), as the data gate writes
import { PAGE_MAX } from "../shared/index.js";
import { CASELESS_TYPES, uniqueKey } from "../shared/fieldChecks.js";
import { isMultiple, valuesIn } from "../shared/multiple.js";
import { ownerFieldOf } from "../shared/tableAccess.js";
import { uniqueViolationOf } from "./anyapi.js";
import { GateError } from "./validate.js";
import { togetherTakenIn } from "./uniqueTogether.js";

/**
 * The record checks that need more than the record: a person field holds someone in the home now (read once per
 * call, so an import's rows share it), reads back with their name and is imported by it; a one-to-one link (a link field
 * marked unique) and a unique field (D-140), which the database keeps, refused in the field's own words.
 * @param {object} dependencies
 * @param {{ activeIds: (options: object) => Promise<Array<string | number>>, names: (ids: string[], options: object) =>
 *   Promise<Map<string, string>> }} dependencies.people the home's members
 */
export function createRecordChecks({ people }) {
  // The home's members, read once per call (an import's rows share it).
  const membersOfCall = new WeakMap();
  async function membersOf(ctx) {
    if (!membersOfCall.has(ctx)) membersOfCall.set(ctx, people.activeIds(ctx.options).then((ids) => new Set(ids.map(String))));
    return membersOfCall.get(ctx);
  }

  /** The home's members by name, lowercased, each to their ids (several share a name), as a sheet's person column names them. */
  async function membersByName(ctx) {
    const byName = new Map();
    for (const [id, name] of await people.names([...(await membersOf(ctx))], ctx.options)) {
      const key = String(name).trim().toLowerCase();
      byName.set(key, [...(byName.get(key) || []), String(id)]);
    }
    return byName;
  }

  /**
   * A person field set holds someone who is in the home now, each of a field holding several (D-334); with `before` (an
   * update), only the ones it changes, so a record keeps a member who has left until someone sets another.
   */
  async function checkPeople(ctx, table, values, before = null) {
    const held = (field) => new Set(before ? valuesIn(field, before[field.id]).map(String) : []);
    const added = (field) => valuesIn(field, values[field.id]).map(String).filter((id) => !held(field).has(id));
    const given = table.fields.filter((field) => field.type === "person" && values[field.id] && added(field).length);
    if (!given.length) return;
    const members = await membersOf(ctx);
    for (const field of given) {
      if (added(field).some((id) => !members.has(id))) {
        throw new GateError(400, `${field.label}: must be someone in this home.`, {
          code: "apps_value_person_unknown",
          params: { field: field.label }
        });
      }
    }
  }

  // One-to-one links and unique fields (D-140): the database keeps them (anyapi.js uniqueDeclaration, amended 2026-12-17),
  // and answers a second live record with a value in the field's own words here.
  const uniqueFields = (table) => table.fields.filter((entry) => entry.options?.unique && !entry.obsolete);
  /** A personal table's records of one person (`owner`), as a where part; null for a table everyone shares. */
  const ownedBy = (table, owner) => {
    const field = ownerFieldOf(table);
    return field ? { kind: "compare", op: "=", field: { name: field.id, lower: false }, value: JSON.stringify(String(owner ?? "")) } : null;
  };
  const ownerOf = (table, row) => {
    const field = ownerFieldOf(table);
    return field ? String(row?.[field.id] ?? "") : null;
  };
  const taken = (field) =>
    field.type === "link"
      ? new GateError(409, `${field.label}: that record already has one, and it can have only one.`, {
        code: "apps_link_unique_taken",
        params: { field: field.label }
      })
      : new GateError(409, `${field.label}: another record already has that, and each record's must be different.`, {
        code: "apps_value_unique_taken",
        params: { field: field.label }
      });

  /**
   * The rows of a change of many records (`data`, each `{ id, ...values }`) that give a unique field a value, with just
   * those fields emptied: written before the rows themselves, so records swapping their values in one call (one's email
   * to the other and back) never hold one value at once between the two rows' writes. The database still refuses records
   * that end holding one value.
   * @param {{ fields: object[] }} table
   * @param {Array<Record<string, unknown>>} data
   */
  function uniqueCleared(table, data) {
    const fields = uniqueFields(table).map((field) => field.id);
    const given = (row, id) => Object.hasOwn(row, id) && row[id] !== null && row[id] !== undefined && row[id] !== "";
    return data
      .map((row) => fields.filter((id) => given(row, id)))
      .flatMap((set, index) => (set.length ? [{ id: data[index].id, ...Object.fromEntries(set.map((id) => [id, null])) }] : []));
  }

  /**
   * The database's refusal of a write to `table` that gave a unique field (or a one-to-one link) a value another live
   * record holds, as the person reads it (apps_value_unique_taken, apps_link_unique_taken), whatever the tables this
   * server has cached knew of the field; null for any other error. A key the record store couldn't name (a statement of
   * the gate's own) is the table's.
   * @param {{ label: string, fields: object[] }} table
   * @param {unknown} error
   */
  function uniqueRefusal(table, error) {
    const violation = uniqueViolationOf(error);
    if (!violation) return null;
    const field = table.fields.find((entry) => entry.id === violation.field);
    if (field) return taken(field);
    return new GateError(409, `${table.label}: another record already has one of these values, and each record's must be different.`, {
      code: "apps_value_unique_taken",
      params: { field: table.label }
    });
  }

  /**
   * Records' unique values and one-to-one links (an import's rows, a file's changes, an upgrade's copy), told row by row
   * before they are written, as an import reports each row it refuses: each value at most once among them, and none a
   * live record holds already. Answers each row that can't go in, by its index, with its refusal: one read per unique
   * field and PAGE_MAX values, whatever the rows, in `txOptions`' transaction when given. Only a report: the database
   * refuses a record that gets in first meanwhile, as it does every save (uniqueRefusal). Rows changing records (a file's
   * changes) give them as stored in `before`, by index: a record among them isn't another record taking a value, and of
   * two rows giving one value, the one whose record holds it already keeps it. The table's fields unique together
   * (D-334) are told the same way (togetherTakenIn), unless `together` is false.
   */
  async function uniqueTakenIn(api, table, rows, txOptions = null, { before = [], together = true } = {}) {
    const refused = [];
    const own = new Set(before.map((record) => String(record.id)));
    // On a personal table each person's values are their own (D-145): the rows are checked by their owner, a group each
    // (an import's are all its person's), and a value is a target within its owner's group.
    const groups = Map.groupBy([...rows.entries()], ([, row]) => ownerOf(table, row));
    for (const field of uniqueFields(table)) {
      for (const [owner, entries] of groups) {
        const firstRow = new Map();
        const written = new Map();
        const holds = (index, target) => {
          const held = before[index]?.[field.id];
          return held !== null && held !== undefined && held !== "" && String(uniqueKey(field, held)) === target;
        };
        for (const [index, row] of entries) {
          if (row[field.id] === null || row[field.id] === undefined || row[field.id] === "") continue;
          const target = String(uniqueKey(field, row[field.id]));
          if (firstRow.has(target)) {
            const keeps = holds(index, target);
            refused.push({ index: keeps ? firstRow.get(target) : index, error: taken(field) });
            if (keeps) firstRow.set(target, index);
          } else {
            firstRow.set(target, index);
            written.set(target, row[field.id]);
          }
        }
        const targets = [...firstRow.keys()];
        for (let start = 0; start < targets.length; start += PAGE_MAX) {
          const batch = targets.slice(start, start + PAGE_MAX);
          // The values as written: the database folds their case as it folds the field's (sqlPlan).
          const values = field.type === "number" ? batch.map(Number) : batch.map((target) => String(written.get(target)));
          const holdingAny = { kind: "in", field: { name: field.id, lower: CASELESS_TYPES.has(field.type) }, value: "targets" };
          const mine = ownedBy(table, owner);
          const where = { plan: mine ? { kind: "and", items: [holdingAny, mine] } : holdingAny, variables: { targets: "dyn" }, values: { targets: values } };
          const params = { queryParams: { page: { size: batch.length } }, ...(txOptions ? { transaction: txOptions.trx } : {}) };
          const found = await api.resources[table.id].query(params, { where });
          for (const record of found.data.filter((entry) => !own.has(String(entry.id)))) {
            refused.push({ index: firstRow.get(String(uniqueKey(field, record[field.id]))), error: taken(field) });
          }
        }
      }
    }
    if (together) refused.push(...(await togetherTakenIn(api, table, rows, txOptions, { before })));
    return refused.sort((a, b) => a.index - b.index);
  }

  /**
   * A page's person values as { id, label }, each of a field holding several (D-334): one read of names and one of who's
   * in the home, whatever the page.
   */
  async function labelPeople(ctx, table, records) {
    // The member's name, or "Former member" for someone who has left.
    const personFields = table.fields.filter((entry) => entry.type === "person");
    const held = records.flatMap((record) => personFields.flatMap((field) => valuesIn(field, record[field.id])));
    const memberIds = [...new Set(held.filter(Boolean).map(String))];
    // Their names and who is a member now, read together.
    const both = () => Promise.all([people.names(memberIds, ctx.options), people.activeIds(ctx.options)]);
    const [named, active] = memberIds.length ? await both() : [new Map(), []];
    const current = new Set(active.map(String));
    for (const record of records) {
      for (const field of personFields) {
        const id = record[field.id];
        if (!id) continue;
        const labelled = (each) => ({ id: String(each), label: current.has(String(each)) ? (named.get(String(each)) ?? "Someone") : "Former member" });
        record[field.id] = isMultiple(field) ? valuesIn(field, id).map(labelled) : labelled(id);
      }
    }
  }

  return Object.freeze({
    membersByName,
    checkPeople,
    uniqueCleared,
    uniqueRefusal,
    uniqueTakenIn,
    labelPeople
  });
}
