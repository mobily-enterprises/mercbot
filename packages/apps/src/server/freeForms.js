import { celSchema, formulaRecord, limitProblem } from "../shared/index.js";
import { freeFormTable, isFreeForm, readsForm } from "../shared/freeForms.js";
import { GateError, cleanValueOf } from "./validate.js";

// What a press of a form of its own fields (D-334, shared/freeForms.js) hands its steps: what was typed, as each field's
// type keeps it, and held to the field's rules as the data gate holds a record's, since no record's write will.

const blank = (value) => value === null || value === undefined || (Array.isArray(value) && !value.length);

/**
 * The values a form of its own fields holds, by key: each of its fields' given value cleaned as its type keeps it (money
 * in cents, a number a number), null for one not given or empty. A value its type can't keep is refused (cleanValueOf).
 * @param {{ fields: object[] }} table the form as a table (freeFormTable)
 * @param {Record<string, unknown> | undefined} values what the browser sent, by key
 */
function freeFormValues(table, values) {
  return Object.fromEntries(table.fields.map((field) => [field.key, cleanValueOf(field, values?.[field.key])]));
}

/**
 * Refuses what a form of its own fields holds, as the browser's form shows it wrong (AppForm.vue): a field it shows (its
 * `showIf`) left empty when required (its own `required`, true or a formula), or breaking its min, max or pattern.
 * @param {object} formNode the form
 * @param {{ fields: object[] }} table the form as a table (freeFormTable)
 * @param {Record<string, unknown>} values what it holds (freeFormValues)
 * @param {(setting: unknown) => unknown} evaluate the press's formulas, the form in scope
 */
function refuseFreeFormProblem(formNode, table, values, evaluate) {
  for (const entry of formNode.fields || []) {
    const field = table.fields.find((candidate) => candidate.key === entry?.key);
    if (!field || (entry.showIf !== undefined && evaluate(entry.showIf) !== true)) continue;
    const value = values[field.key];
    if (entry.required !== undefined && blank(value) && evaluate(entry.required) === true) {
      throw new GateError(400, `${field.label} is required.`, { code: "apps_field_required", params: { field: field.label } });
    }
    const broken = blank(value) ? "" : limitProblem(field, value);
    if (broken) throw new GateError(400, `${field.label}: ${broken}`, { code: "apps_value_out_of_range", params: { field: field.label } });
  }
}

/**
 * What a form of its own fields holds as a press's formulas read it, or null for any other form: the form as a table
 * (freeFormTable), what was typed (freeFormValues), and `form` as its formulas see it (`variables`) and work it out.
 * @param {object | null} formNode the form around the pressed button
 * @param {Record<string, unknown> | undefined} given what the browser sent, by key
 */
export function freeFormHeld(formNode, given) {
  if (!isFreeForm(formNode)) return null;
  const table = freeFormTable(formNode);
  const values = freeFormValues(table, given);
  return {
    table,
    values,
    variables: { ...celSchema(table), valid: "bool", changed: "bool", values: "map" },
    form: { ...formulaRecord(table, values), valid: true, changed: true, values }
  };
}

/**
 * Whether a press of a form of its own fields is followed by its onSubmit: one sending what it holds (its steps read
 * `form.`), once its steps have run, with no record made. Such a press is refused while the form is wrong
 * (refuseFreeFormProblem), as the browser's form holds it back.
 * @param {object} formNode
 * @param {{ table: object, values: Record<string, unknown> }} free what the form holds (freeFormHeld)
 * @param {object[]} steps the pressed button's steps
 * @param {(setting: unknown) => unknown} evaluate the press's formulas, the form in scope
 */
export function freeFormSubmits(formNode, free, steps, evaluate) {
  if (!readsForm(steps)) return false;
  refuseFreeFormProblem(formNode, free.table, free.values, evaluate);
  return Boolean(formNode.onSubmit);
}
