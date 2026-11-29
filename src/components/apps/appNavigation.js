// An app's screens in the shell's navigation (D-167). Pure, for AppFrame.
import { topLevelScreens } from "@local/apps/shared";

/**
 * How each kind of move between an app's screens enters the browser's history: a button's `go` opens the next screen
 * as a page of its own, so the shell's trail (its Up) and the browser's Back come back to the screen it left; the
 * app's navigation (rail, tabs, bottom bar, Settings gear) moves between its top-level screens in place, so those
 * moves never stack.
 */
export const MOVES = Object.freeze({ go: "push", navigation: "replace" });

/**
 * Whether a screen is below the top level: any screen but the app's first and those in its navigation, its Settings
 * ones included. Its bar shows its title after the shell's Up, rather than the app's close.
 * @param {any} definition
 * @param {string} screenKey
 */
export function belowTop(definition, screenKey) {
  return Boolean(screenKey) && !topLevelScreens(definition).has(screenKey);
}
