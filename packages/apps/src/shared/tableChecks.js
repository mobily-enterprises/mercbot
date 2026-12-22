import { tableFormulaToIds, tableFormulaToNames } from "./definitions.js";
import { celSchema, checkFormula, evaluateFormula, isFormula } from "./formulas.js";

// A table's checks (D-334): rules across its fields, such as "ends on or after it starts", that no one field's own
// checks can say. Each is `{ when, message }`: `when` a formula of the record as it is saved, by field names, true for
// a record the table refuses, and `message` the words the person reads then. They are stored in the table's options
// with their formulas by field ids, so renames never touch them, and the data gate keeps them on every save
// (server/tableChecks.js). A table without checks, as every one stored before them, saves any record its fields take.

/** The most checks a table holds. */
export const TABLE_CHECKS_MAX = 10;
const MESSAGE_MAX = 200;
const FORMULA_MAX = 2000;

/**
 * A table's checks as given, cleaned and their formulas by field ids, for storing: `{ checks }`, none for null or an
 * empty list, or `{ problem }` in words naming the check.
 * @param {{ key: string, fields: object[] }} table the table as it will be, its fields with ids, keys and types
 * @param {unknown} given
 */
export function cleanTableChecks(table, given) {
  if (given === undefined || given === null) return { checks: [] };
  if (!Array.isArray(given)) return { problem: `${table.key}'s checks are a list of { when, message }.` };
  if (given.length > TABLE_CHECKS_MAX) return { problem: `${table.key} has ${given.length} checks: a table holds at most ${TABLE_CHECKS_MAX}.` };
  const checks = [];
  for (const [index, check] of given.entries()) {
    const problem = checkProblem(table, check);
    if (problem) return { problem: `${table.key}'s check ${index + 1}: ${problem}` };
    checks.push({ when: tableFormulaToIds(check.when.trim(), table).formula, message: check.message.trim() });
  }
  return { checks };
}

/** Why one check can't be a table's, or "". */
function checkProblem(table, check) {
  const when = typeof check?.when === "string" ? check.when.trim() : "";
  if (!isFormula(when) || when === "=" || when.length > FORMULA_MAX) {
    return 'its when is a formula starting with "=", true for a record the table refuses, e.g. "=ends < starts".';
  }
  const message = typeof check.message === "string" ? check.message.trim() : "";
  if (!message || message.length > MESSAGE_MAX) return `its message says what is wrong, in at most ${MESSAGE_MAX} characters.`;
  const { errors } = tableFormulaToIds(when, table);
  if (errors.length) return errors[0];
  const result = checkFormula(celSchema(table), when);
  if (result.error) return result.error;
  return result.type === "bool" || result.type === "dyn" ? "" : `its when gives ${result.type}, not yes or no.`;
}

const named = new WeakMap();

/**
 * A table's checks with their formulas by field names, as the Builder reads and writes them: none for a table stored
 * before checks. A field removed since stays in a formula by its id, and that check refuses nothing. Kept for each
 * table object, as the registry's are frozen and cached.
 * @param {{ fields: object[], options?: { checks?: { when: string, message: string }[] } }} table
 */
export const tableChecksByNames = (table) => namedOf(table).checks;

/** A table's checks by names and its record's formula schema, worked out once for each table object. */
function namedOf(table) {
  if (!named.has(table)) {
    const stored = Array.isArray(table.options?.checks) ? table.options.checks : [];
    const checks = stored.map((check) => ({ when: tableFormulaToNames(check.when, table), message: check.message }));
    named.set(table, { checks, schema: checks.length ? celSchema(table) : null });
  }
  return named.get(table);
}

/**
 * The first of a table's checks a record refuses, or null: `record` is the record as formulas see it (by field names,
 * as formulaRecord gives it, its calculated fields worked out). A check that fails to work out refuses nothing.
 */
export function failedCheck(table, record) {
  const { checks, schema } = namedOf(table);
  return checks.find((check) => {
    try {
      return evaluateFormula(schema, check.when, record) === true;
    } catch {
      return false;
    }
  }) ?? null;
}
