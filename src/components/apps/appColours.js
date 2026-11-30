import { Hct, hexFromArgb } from "@material/material-color-utilities";
import { COLOUR_NAMES } from "@local/apps/shared";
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
