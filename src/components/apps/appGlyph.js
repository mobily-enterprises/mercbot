import { APP_ICONS } from "@local/apps/shared/appIcons";

// An app's tile picture on its own, so the sidebar's Apps rows (AppTile.vue) draw without apps' screen runtime
// (appRuntime.js, with its formulas), which loads with the first app screen shown (Speed pass).

/** The picture an app, a view or a template wears on its tile, drawn white on its colour; an unknown name draws "apps". */
export const appGlyph = (name) => `svg:${APP_ICONS[name] || APP_ICONS.apps}`;
