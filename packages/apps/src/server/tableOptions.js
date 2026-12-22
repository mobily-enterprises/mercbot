// A table's own options (D-334), all kept together in `app_tables.options` by field ids: its `repeat` (shared/repeats.js),
// its `checks` across its fields (shared/tableChecks.js), its fields `unique` together (shared/uniqueTogether.js) and
// its `noOverlap` (shared/noOverlap.js). Each is given by names, checked against the table's fields, and changed with the
// others kept; the registry (registry.js) makes and changes them through these.
import { homeIdOf } from "./callOptions.js";
import { RegistryError, newId } from "./registry.js";
import { CASELESS_TYPES } from "../shared/fieldChecks.js";
import { cleanNoOverlap, noOverlapByNames } from "../shared/noOverlap.js";
import { PREVIOUS_KEY, repeatByIds } from "../shared/repeats.js";
import { ownerFieldOf } from "../shared/tableAccess.js";
import { cleanTableChecks, tableChecksByNames } from "../shared/tableChecks.js";
import { togetherWords, uniqueTogetherByIds, uniqueTogetherByNames, uniqueTogetherOf } from "../shared/uniqueTogether.js";

/**
 * A new table's repeat (D-334, shared/repeats.js) as given by names, checked against `fields`, the table's as they will
 * be, and stored by ids; its Previous field, the link from each next record to the one it follows, is added to `fields`.
 * Refused in words for a repeat naming fields the table lacks, or a table with a field of that name already.
 */
export function repeatOf(table, fields, given) {
  const refused = (problem) =>
    new RegistryError(400, `${table.key}'s repeat: ${problem}`, { code: "apps_table_repeat_invalid", params: { table: table.key, problem } });
  if (fields.some((field) => field.key === PREVIOUS_KEY)) throw refused(`"${PREVIOUS_KEY}" is the field it links each next record to the one it follows by: name yours otherwise.`);
  const { repeat, problem } = repeatByIds(given, fields);
  if (problem) throw refused(problem);
  fields.push({ id: newId("f"), tableId: table.id, key: PREVIOUS_KEY, label: "Previous", type: "link", options: { target: table.id }, position: fields.length });
  return repeat;
}

/**
 * A table's checks (D-334) as given, by field names, cleaned and by field ids for storing; refused (400
 * apps_table_checks_invalid) in words naming the check.
 * @param {{ id: string, key: string, fields: object[] }} table the table as it will be
 */
function storedChecks(table, given) {
  const { checks, problem } = cleanTableChecks(table, given);
  if (problem) throw new RegistryError(400, problem, { code: "apps_table_checks_invalid", params: { table: table.key } });
  return checks;
}

/** A table's options with `checks` as its checks: null once it has none at all, as a table stored before them. */
function withChecks(options, checks) {
  const { checks: _checks, ...rest } = options || {};
  const next = checks.length ? { ...rest, checks } : rest;
  return Object.keys(next).length ? next : null;
}

/**
 * A table's options (D-334) with its fields unique together as given by names (`given`, shared/uniqueTogether.js),
 * checked against `table`'s fields as they will be and by ids for storing: null once it has none at all, as a table
 * stored before them. Refused (400 apps_unique_together_invalid) in words.
 * @param {{ key: string, fields: object[], options?: object | null }} table
 */
function withUniqueTogether(table, given) {
  const { unique, problem } = uniqueTogetherByIds(given, table.fields);
  if (problem) {
    throw new RegistryError(400, `${table.key}'s unique together: ${problem}`, { code: "apps_unique_together_invalid", params: { table: table.key } });
  }
  const { unique: _unique, ...rest } = table.options || {};
  const next = unique ? { ...rest, unique } : rest;
  return Object.keys(next).length ? next : null;
}

/**
 * A table's no-overlap (D-334) as given, by field names, cleaned and by field ids for storing; refused (400
 * apps_table_no_overlap_invalid) in words naming what's wrong.
 * @param {{ key: string, fields: object[] }} table the table as it will be
 */
function storedNoOverlap(table, given) {
  const { noOverlap, problem } = cleanNoOverlap(table, given);
  if (problem) throw new RegistryError(400, problem, { code: "apps_table_no_overlap_invalid", params: { table: table.key } });
  return noOverlap;
}

/** A table's options with `noOverlap` as its no-overlap, the others kept: null once it has none, as a table stored before them. */
function withNoOverlap(options, noOverlap) {
  const { noOverlap: _old, ...rest } = options || {};
  const next = noOverlap ? { ...rest, noOverlap } : rest;
  return Object.keys(next).length ? next : null;
}

/**
 * A table's checks replaced by `given` (by names; null or an empty list takes them away), the registry's
 * `changeTableChecks`, in its transaction: checked against the table's fields as they are, its row locked, audited and
 * answered by names.
 * @param {{ appTables: object, tableOf: Function, lockedTable: Function, audit: Function }} registry
 */
export async function replaceTableChecks({ appTables, tableOf, lockedTable, audit }, actor, tableIdOrKey, given, txOptions) {
  const row = await tableOf(tableIdOrKey, txOptions);
  if (row.obsoleteAt) throw new RegistryError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
  const table = await lockedTable(row.id, txOptions);
  const options = withChecks(table.options, storedChecks(table, given));
  const checks = tableChecksByNames({ ...table, options });
  await audit(actor, row.id, { changedTableChecks: { key: row.key, from: tableChecksByNames(table), to: checks } }, txOptions);
  await appTables.patch(row.id, { options }, { ...txOptions, returning: "none" });
  return { id: row.id, key: row.key, checks };
}

/**
 * A table's fields unique together replaced by `given` (by names; null or an empty list takes them away), the registry's
 * `changeUniqueTogether`: in one transaction, the table's row held (its home first, D-130), each list refused (409
 * apps_unique_together_shared) while two live records share its values, as the data gate compares them; audited, and
 * answered by names. Every server drops its tables once it's in (`changed`).
 * @param {object} parts the registry's own: appTables, anyapi, tablesOf, tableOf, lockedHeld, audit and changed
 */
export async function changeTogether(parts, actor, tableIdOrKey, given, options) {
  const { appTables, anyapi, tablesOf, tableOf, lockedHeld, audit, changed } = parts;
  const api = await anyapi.instanceFor(homeIdOf(options), await tablesOf(options));
  const table = await appTables.withTransaction(options, async (txOptions) => {
    const row = await tableOf(tableIdOrKey, txOptions);
    if (row.obsoleteAt) throw new RegistryError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
    const held = await lockedHeld(row.id, txOptions);
    const next = { ...held, options: withUniqueTogether(held, given) };
    const owner = ownerFieldOf(held)?.id ?? null;
    for (const { fields } of uniqueTogetherOf(next)) {
      const lower = fields.filter((field) => CASELESS_TYPES.has(field.type)).map((field) => field.id);
      const count = await anyapi.sharedTogether(api, held, fields.map((field) => field.id), { lower, owner, txOptions });
      if (!count) continue;
      throw new RegistryError(409, `${togetherWords(fields)} can't be unique together yet: ${count} records share their values. Change them first.`, {
        code: "apps_unique_together_shared",
        params: { fields: togetherWords(fields), count }
      });
    }
    const unique = uniqueTogetherByNames(next) ?? [];
    await audit(actor, row.id, { changedUniqueTogether: { key: row.key, from: uniqueTogetherByNames(held) ?? [], to: unique } }, txOptions);
    await appTables.patch(row.id, { options: next.options }, { ...txOptions, returning: "none" });
    return { id: row.id, key: row.key, unique };
  });
  await changed(options);
  return table;
}

/**
 * The registry's `changeNoOverlap`: a table's no-overlap (D-334) replaced by `given` (by names; null takes it away), in
 * its own transaction, checked against the table's fields as they are, its row locked and its home held first (D-130),
 * audited and answered by names.
 * @param {{ appTables: object, tableOf: Function, lockedHeld: Function, audit: Function, changed: Function }} registry
 */
export function noOverlapChanger({ appTables, tableOf, lockedHeld, audit, changed }) {
  return async function changeNoOverlap(actor, tableIdOrKey, given, options) {
    const table = await appTables.withTransaction(options, async (txOptions) => {
      const row = await tableOf(tableIdOrKey, txOptions);
      if (row.obsoleteAt) throw new RegistryError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
      const locked = await lockedHeld(row.id, txOptions);
      const next = withNoOverlap(locked.options, storedNoOverlap(locked, given));
      const noOverlap = noOverlapByNames({ ...locked, options: next ?? {} });
      await audit(actor, row.id, { changedNoOverlap: { key: row.key, from: noOverlapByNames(locked), to: noOverlap } }, txOptions);
      await appTables.patch(row.id, { options: next }, { ...txOptions, returning: "none" });
      return { id: row.id, key: row.key, noOverlap };
    });
    await changed(options);
    return table;
  };
}

/**
 * The registry's `changeRepeat`: an existing table made to repeat (D-334, shared/repeats.js), `given` by names, checked
 * against its fields as they are, stored by ids with its other options kept, in its own transaction, its row locked and
 * its home held first (D-130), audited and answered by names. Its Previous field, the link from each next record to the
 * one it follows, is added first when it has none (`addFields`), as a new repeating table gets it. One that repeats
 * already keeps its repeat. Refused in words for a repeat naming fields the table lacks, or a "previous" field of its own
 * that isn't that link.
 * @param {{ appTables: object, tableOf: Function, lockedHeld: Function, audit: Function, changed: Function, addFields: Function }} registry
 */
export function repeatChanger({ appTables, tableOf, lockedHeld, audit, changed, addFields }) {
  return async function changeRepeat(actor, tableIdOrKey, given, options) {
    const refused = (key, problem) =>
      new RegistryError(400, `${key}'s repeat: ${problem}`, { code: "apps_table_repeat_invalid", params: { table: key, problem } });
    const before = await appTables.withTransaction(options, async (txOptions) => {
      const row = await tableOf(tableIdOrKey, txOptions);
      if (row.obsoleteAt) throw new RegistryError(404, `No table "${tableIdOrKey}".`, { code: "apps_table_not_found", params: { table: tableIdOrKey } });
      return lockedHeld(row.id, txOptions);
    });
    const previous = before.fields.find((field) => !field.obsolete && field.key === PREVIOUS_KEY);
    if (previous && (previous.type !== "link" || previous.options?.target !== before.id)) {
      throw refused(before.key, `"${PREVIOUS_KEY}" is the field it links each next record to the one it follows by, and ${before.key} has a field of that name already.`);
    }
    const checked = repeatByIds(given, before.fields);
    if (checked.problem && !before.options?.repeat) throw refused(before.key, checked.problem);
    if (!previous && !before.options?.repeat) await addFields(actor, before.id, [{ key: PREVIOUS_KEY, label: "Previous", type: "link", target: before.id }], options);
    const table = await appTables.withTransaction(options, async (txOptions) => {
      const locked = await lockedHeld(before.id, txOptions);
      if (locked.options?.repeat) return { id: locked.id, key: locked.key, repeat: locked.options.repeat };
      const { repeat, problem } = repeatByIds(given, locked.fields);
      if (problem) throw refused(locked.key, problem);
      await audit(actor, locked.id, { changedRepeat: { key: locked.key, to: given } }, txOptions);
      await appTables.patch(locked.id, { options: { ...locked.options, repeat } }, { ...txOptions, returning: "none" });
      return { id: locked.id, key: locked.key, repeat };
    });
    await changed(options);
    return table;
  };
}

/**
 * A new table's own options (D-334), whichever are given, in one object: its `checks`, its `repeat` (by ids, already
 * worked out), its fields `unique` together and its `noOverlap`; null when it has none.
 * @param {{ id: string, key: string, fields: object[] }} table the table as it will be
 */
export function createdOptions(table, input, repeat) {
  const checked = withChecks(null, storedChecks(table, input?.checks));
  const together = withUniqueTogether({ ...table, options: repeat ? { ...checked, repeat } : checked }, input?.unique);
  return withNoOverlap(together, storedNoOverlap(table, input?.noOverlap));
}
