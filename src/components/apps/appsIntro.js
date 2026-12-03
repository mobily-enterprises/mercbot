// BotApp Center's "Create an app" tile (D-158): apps are made by talking to the Builder, and the tile, first among the
// apps, says so in a dialog. Once the dialog is read on this device the tile goes, unless the home has no apps, where
// it is the way in; it's never among views or removed apps alone.

/**
 * Whether the tile shows.
 * @param {{ seen: boolean, apps: number, showing: "all" | "apps" | "views" | "retired" }} state
 */
export function showsCreateTile({ seen, apps, showing }) {
  if (showing === "views" || showing === "retired") return false;
  return !seen || apps === 0;
}

/**
 * Whether BotApp Center's compact Create an app shows (D-235, amending D-158): for a returning person, once the tile has
 * gone, so there's always a way to start an app; never beside the tile, nor among views or removed apps.
 * @param {{ seen: boolean, apps: number, showing: "all" | "apps" | "views" | "retired" }} state
 */
export function showsCreateEntry(state) {
  return (state.showing === "all" || state.showing === "apps") && !showsCreateTile(state);
}

/** What a request to the Builder starts with, ready to finish in its chat (D-235). */
export const APP_REQUEST_START = "I'd like an app for ";

/** What people have asked for, as the dialog's examples. */
export const APP_EXAMPLES = Object.freeze([
  "A shared shopping list for the house",
  "A log of my car's fuel and services, with what each month costs",
  "A sign-up sheet for the school trip, with who has paid",
  "A course that teaches me Spanish, with a quiz after each lesson"
]);
