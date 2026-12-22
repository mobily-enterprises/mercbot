import { FIELD_REFERENCE } from "./formulas.js";
import { isObject } from "./definitions.js";
import { CHIP_TONES } from "./listParts.js";
import { ICONS } from "./check.js";
import { COLOUR_NAMES } from "./theme/index.js";

// A choice field's values each carry their own look (D-334): a status's "Done" is green with a tick and its "Late" red,
// wherever it shows as a chip (a list row's, a chip part's, a table's chip column, a board's column, filter chips) or
// colours an avatar, with no tone formula on the part; a part's own tone still wins. A field's `choices` are given as
// plain words, as ever, or as { "value", "tone"?, "colour"?, "icon"? }: the field keeps its choices as words, as every
// reader of them always had them, and each look in `looks`, by its choice's words, so a field saved before looks has
// none and draws as it did.

/** What a choice's look may say: its chip's tone, its colour (a chip's fill and an avatar's), and its chip's icon. */
const LOOK_KEYS = Object.freeze(["tone", "colour", "icon"]);

/** A choice's words, from plain words or a choice with a look. */
export const choiceValue = (choice) => String((isObject(choice) ? choice.value : choice) ?? "").trim();

/**
 * Why a look can't be a choice's, in words naming it, or null when it can: only tone, colour and icon, each one the
 * platform draws.
 * @param {string} value
 * @param {Record<string, unknown>} look
 * @returns {string | null}
 */
export function lookProblem(value, look) {
  if (!isObject(look)) return `The choice "${value}" has a look that isn't { "tone", "colour", "icon" }.`;
  const other = Object.keys(look).find((key) => !LOOK_KEYS.includes(key));
  if (other !== undefined) return `The choice "${value}" has "${other}": a choice has only its value, and a tone, a colour and an icon.`;
  if (look.tone !== undefined && !CHIP_TONES.includes(look.tone)) return `The choice "${value}" has the tone "${look.tone}": a tone is one of ${CHIP_TONES.join(", ")}.`;
  if (look.colour !== undefined && !COLOUR_NAMES.includes(look.colour)) return `The choice "${value}" has the colour "${look.colour}": a colour is one of ${COLOUR_NAMES.join(", ")}.`;
  if (look.icon !== undefined && !ICONS.includes(look.icon)) return `The choice "${value}" has the icon "${look.icon}", which isn't one: an icon is a part icon (such as check, clock or alert) or an app icon.`;
  return null;
}

/**
 * A field's choices as given, as the field keeps them: `values`, each choice's words once, in order, and `looks`, the
 * looks of those with one, by their words; `problem` says the first look the platform can't draw, or null.
 * @param {ReadonlyArray<unknown>} choices
 * @returns {{ values: string[], looks: Record<string, { tone?: string, colour?: string, icon?: string }>, problem: string | null }}
 */
export function splitChoices(choices) {
  const values = [];
  const looks = {};
  let problem = null;
  for (const choice of Array.isArray(choices) ? choices : []) {
    const value = choiceValue(choice);
    if (!value || values.includes(value)) continue;
    values.push(value);
    if (!isObject(choice)) continue;
    const look = Object.fromEntries(Object.entries(choice).filter(([key, given]) => key !== "value" && given !== undefined && given !== null));
    problem ??= lookProblem(value, look);
    if (Object.keys(look).length) looks[value] = look;
  }
  return { values, looks, problem };
}

/**
 * A field's choices as written in a template or shown to a bot: plain words, and each one with a look as
 * { "value", ...its look }.
 * @param {{ choices?: string[], looks?: Record<string, object> }} options
 */
export const choicesWithLooks = (options) =>
  (options?.choices || []).map((value) => (isObject(options.looks?.[value]) ? { value, ...options.looks[value] } : value));

/**
 * The look of a field's value: its choice's tone, colour and icon, or null when the field is no choice field, the value
 * none of its choices, or its choice has no look (a field saved before looks).
 * @param {{ type?: string, options?: { looks?: Record<string, object> } } | null | undefined} field
 * @param {unknown} value
 * @returns {{ tone?: string, colour?: string, icon?: string } | null}
 */
export function choiceLook(field, value) {
  if (field?.type !== "choice" || typeof value !== "string") return null;
  const looks = field.options?.looks;
  return isObject(looks) && Object.hasOwn(looks, value) && isObject(looks[value]) ? looks[value] : null;
}

/**
 * The look of what a part shows when that is a plain reference to a choice field of its row ("=row.status"): its
 * choice's, or null.
 * @param {unknown} setting
 * @param {{ fields?: ReadonlyArray<object> } | null | undefined} table
 * @param {Record<string, unknown> | null | undefined} record
 */
export function referencedLook(setting, table, record) {
  const key = FIELD_REFERENCE.exec(String(setting ?? ""))?.[1];
  const field = key && table?.fields?.find((entry) => !entry.obsolete && entry.key === key);
  return field && record ? choiceLook(field, record[key]) : null;
}

/** The tone a choice's chip takes from its look: its tone, else its colour, or undefined when it says neither. */
export const lookTone = (look) => look?.tone ?? look?.colour;
