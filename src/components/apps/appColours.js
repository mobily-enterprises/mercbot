import { Hct, hexFromArgb } from "@material/material-color-utilities";
import { COLOUR_NAMES, lookTone, referencedLook } from "@local/apps/shared";
import { ICON_PATHS } from "./appRuntime.js";

// Named colours for what a record says it is (D-177, amended): a list's colour, a category's, a status a person chose
// ("Orange" reads orange). Each is a Material 3 tonal pair, a container and the words on it, from the colour's hue at the
// tones the scheme's own containers use, light and dark, so it sits with the app's colours and stays readable in both.
const HUES = Object.freeze({
  red: [25, 48],
  orange: [55, 48],
  amber: [80, 44],
  yellow: [95, 44],
  green: [145, 40],
  teal: [185, 36],
  blue: [255, 40],
  indigo: [275, 40],
  purple: [305, 40],
  pink: [350, 40],
  brown: [45, 16],
  grey: [0, 0],
  gray: [0, 0]
});
export { COLOUR_NAMES };

/** A chip's colour role by its tone, and its icon, so its meaning is not carried by colour alone; primary and neutral have none. */
export const TONE_COLOURS = Object.freeze({ success: "success", warning: "warning", danger: "error", primary: "primary", neutral: undefined });
export const TONE_ICONS = Object.freeze({ success: ICON_PATHS.check, warning: ICON_PATHS.clock, danger: ICON_PATHS.alert });

/**
 * The tonal pair for a named colour ("Orange", "orange"), or null when it names none.
 * @param {unknown} name
 * @param {boolean} dark
 * @returns {{ container: string, on: string } | null}
 */
export function namedColour(name, dark) {
  // Its own names only: a record's words such as "constructor" name no colour.
  const key = String(name ?? "").trim().toLowerCase();
  const found = Object.hasOwn(HUES, key) ? HUES[key] : null;
  if (!found) return null;
  const [hue, chroma] = found;
  const at = (tone) => hexFromArgb(Hct.from(hue, chroma, tone).toInt());
  return dark ? { container: at(30), on: at(90) } : { container: at(90), on: at(10) };
}

/**
 * The fill of a chip or an avatar in a named colour: its tonal pair as a style, or undefined when it names none.
 * @param {unknown} name
 * @param {boolean} dark
 */
export function namedColourStyle(name, dark) {
  const colour = namedColour(name, dark);
  return colour ? { background: colour.container, color: colour.on } : undefined;
}

/**
 * A chip's look by its tone (D-177, amended), the same for a chip part, a table's chip column and a list row's chip: a
 * named colour ("Orange") fills it with its tonal pair; a tone ("success") colours it tonal, with the tone's icon so its
 * meaning isn't carried by colour alone; anything else is a neutral tonal chip.
 * @param {unknown} tone
 * @param {boolean} dark
 * @returns {{ variant: "flat" | "tonal", style?: { background: string, color: string }, color?: string, icon?: string }}
 */
export function chipLook(tone, dark) {
  const style = namedColourStyle(tone, dark);
  if (style) return { variant: "flat", style };
  const known = typeof tone === "string" && Object.hasOwn(TONE_COLOURS, tone);
  return { variant: "tonal", color: known ? TONE_COLOURS[tone] : undefined, icon: known ? TONE_ICONS[tone] : undefined };
}

/**
 * A chip's look by its part's tone, else by its value's own look (D-334: a choice's tone or colour, and its icon), so a
 * chip of "=row.status" is green on "Done" with no tone formula; the part's tone, when it gives one, wins, icon and all.
 * @param {unknown} tone the part's tone as worked out (undefined when it gives none)
 * @param {{ tone?: string, colour?: string, icon?: string } | null} look the value's choice's look, or null
 * @param {boolean} dark
 */
export function valueChipLook(tone, look, dark) {
  if (tone !== undefined && tone !== null && tone !== "") return chipLook(tone, dark);
  const drawn = chipLook(lookTone(look), dark);
  return look?.icon && ICON_PATHS[look.icon] ? { ...drawn, icon: ICON_PATHS[look.icon] } : drawn;
}

/** The colour a value's look gives an avatar (D-334): its colour, else its tone when that names a colour; or undefined. */
export const lookColour = (look) => look?.colour ?? (COLOUR_NAMES.includes(look?.tone) ? look.tone : undefined);

/**
 * A status chip on a row, a card, a tile or a board's card (D-334), as a list row's: its words, and its look by the part's
 * tone (words, or a formula of the row), else by its value's own look; null when it says nothing for this row.
 * @param {{ value: unknown, tone?: unknown } | null | undefined} chip the part's `chip`
 * @param {string} text its words for this row, as shown
 * @param {{ evaluate: (setting: unknown, scope: object) => unknown, scope: { table?: object | null }, record: Record<string, unknown>, dark: boolean }} row
 */
export function rowChip(chip, text, { evaluate, scope, record, dark }) {
  if (!chip || !text) return null;
  const tone = chip.tone === undefined ? undefined : evaluate(chip.tone, scope);
  return { text, look: valueChipLook(tone, referencedLook(chip.value, scope?.table, record), dark) };
}

/** What a row's icon draws when its formula names no icon the platform has (D-334): a small neutral dot. */
export const NEUTRAL_DOT = "svg:M12 8a4 4 0 1 1 0 8a4 4 0 1 1 0-8z";

/**
 * A list item's leading icon by its row (D-334): the icon named (its formula worked out), in its tone's colour role, or
 * a named colour's ink (its hue at the scheme's own accent tone, 40 light and 80 dark), else on-surface-variant as every
 * leading icon; a name the platform has no icon for is the neutral dot, never an error.
 * @param {unknown} name
 * @param {unknown} tone
 * @param {boolean} dark
 * @returns {{ icon: string, color?: string, style?: { color: string } }}
 */
export function rowIconLook(name, tone, dark) {
  const icon = typeof name === "string" && Object.hasOwn(ICON_PATHS, name) ? ICON_PATHS[name] : null;
  if (!icon) return { icon: NEUTRAL_DOT, color: "on-surface-variant" };
  const key = String(tone ?? "").trim().toLowerCase();
  if (Object.hasOwn(HUES, key)) {
    const [hue, chroma] = HUES[key];
    return { icon, style: { color: hexFromArgb(Hct.from(hue, chroma, dark ? 80 : 40).toInt()) } };
  }
  return { icon, color: (typeof tone === "string" && Object.hasOwn(TONE_COLOURS, tone) && TONE_COLOURS[tone]) || "on-surface-variant" };
}
