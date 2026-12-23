// A field's choice looks, moves and reminder (D-334) as the registry takes them (registry.js): each given by names,
// cleaned and checked against the table's fields, stored by ids, or refused in words naming the field; and what a
// template's or the catalog's field gives a home's field made before them (decorations).
import { RegistryError } from "./registry.js";
import { lookProblem, splitChoices } from "../shared/choiceLooks.js";
import { cleanMoves, stampsByIds } from "../shared/choiceMoves.js";
import { REMIND_MEMBERS } from "../shared/reminders.js";

/** A choice field's moves refused (D-334), naming the field and what's wrong with them. */
const movesRefused = (key, problem) =>
  new RegistryError(400, `${key}'s moves: ${problem}`, { code: "apps_field_moves_invalid", params: { field: key, problem } });

/**
 * A field whose moves stamp dates (D-334) with each stamp's field by id, among `fields`, the table's as they will be
 * (shared/choiceMoves.js stampsByIds), refused when one names no date field; `field` itself is changed in place.
 */
export function withStamps(field, fields) {
  if (!field.options?.moves?.stamp) return field;
  const { moves, problem } = stampsByIds(field.options.moves, fields);
  if (problem) throw movesRefused(field.key, problem);
  field.options.moves = moves;
  return field;
}

/**
 * A date-and-time field that reminds (D-334) with its reminder's person field by id, among `fields`, the table's as they
 * will be (named by key or, stored, by id), refused when it names no person field; "members" stays. Changed in place.
 */
export function withReminder(field, fields) {
  const remind = field.options?.remind;
  if (!remind || remind.who === REMIND_MEMBERS) return field;
  const person = fields.find((entry) => !entry.obsolete && entry.type === "person" && (entry.key === remind.who || entry.id === remind.who));
  if (!person) {
    throw new RegistryError(400, `${field.key}'s reminder goes to "${REMIND_MEMBERS}" or a person field of the table, and there's no person field "${remind.who}".`, {
      code: "apps_field_remind_invalid",
      params: { field: field.key, who: remind.who }
    });
  }
  field.options.remind = { ...remind, who: person.id };
  return field;
}

/**
 * A choice field's looks as given to its checks (D-334), `{ "<choice>": { "tone"?, "colour"?, "icon"? } }`, each for one of
 * its choices, cleaned; none when every look is empty. Refused for any other field, a choice it hasn't, or a look the
 * platform can't draw, naming it.
 */
export function choiceLooks(record, given) {
  const fail = (problem) => {
    throw new RegistryError(400, problem, { code: "apps_choice_look_invalid", params: { problem } });
  };
  if (record.type !== "choice") fail(`${record.key} isn't a choice field, so it has no choices to give a look.`);
  if (!given || typeof given !== "object" || Array.isArray(given)) fail('A choice field\'s looks are { "<choice>": { "tone", "colour", "icon" } }, by its choices\' words.');
  const have = record.options?.choices || [];
  const looks = {};
  for (const [value, look] of Object.entries(given)) {
    if (!have.includes(value)) fail(`"${value}" isn't one of ${record.key}'s choices: ${have.join(", ")}.`);
    const cleaned = Object.fromEntries(Object.entries(look || {}).filter(([, part]) => part !== undefined && part !== null));
    const problem = lookProblem(value, cleaned);
    if (problem) fail(problem);
    if (Object.keys(cleaned).length) looks[value] = cleaned;
  }
  return Object.keys(looks).length ? looks : null;
}

/**
 * A choice field's moves (D-334) as given, cleaned (shared/choiceMoves.js cleanMoves), their stamps still by the names
 * given until the table's fields are known (withStamps); undefined when it has none. Refused in words naming the field.
 */
export function movesOf(key, type, given, choices) {
  if (given === undefined || given === null) return undefined;
  if (type !== "choice") throw movesRefused(key, "only a choice field has moves.");
  const { moves, problem } = cleanMoves(given, choices);
  if (problem) throw movesRefused(key, problem);
  return moves;
}

/**
 * What an update gives a home's field from its template (D-334, D-169's amendment of 2026-12-22): its choices' looks, a
 * default, a date-and-time field's reminder and a choice field's moves, each only where the field has none of its own,
 * a choice's only for the choices it has and moves only when they name its choices and their stamps the table's date
 * fields (`fields`, the table's as they are now). Null when it gives nothing. A table's rules come with bringTableRules
 * (templateRules.js); a shared table's fields take the catalog's so (tableCatalog.js).
 */
export function decorations(wanted, field, fields) {
  if (wanted.type !== field.type) return null;
  const have = field.options?.choices || [];
  const given = {};
  if (field.type === "choice" && !field.options?.looks) {
    const looks = Object.entries(splitChoices(wanted.choices || []).looks).filter(([value]) => have.includes(value));
    if (looks.length) given.looks = Object.fromEntries(looks);
  }
  const fits = (value) => field.type !== "choice" || have.includes(value);
  if (wanted.default !== undefined && field.options?.default === undefined && fits(wanted.default)) given.default = wanted.default;
  if (wanted.remind !== undefined && field.options?.remind === undefined) given.remind = wanted.remind;
  const { moves } = field.type === "choice" && wanted.moves && !field.options?.moves ? cleanMoves(wanted.moves, have) : {};
  if (moves && !stampsByIds(moves, fields).problem) given.moves = wanted.moves;
  return Object.keys(given).length ? given : null;
}
