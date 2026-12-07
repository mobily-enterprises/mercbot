import { appsChanged } from "./usePinnedApps.js";

/** The page's news that one of the home's apps has a new live version, or was removed (`liveVersionId` null). */
export const APP_UPDATED = "mercbot:app-updated";

/**
 * The home's news that its apps changed (D-35, 2026-12-07), as its bot events bring it from any server: someone
 * installed, published, renamed, removed or brought back an app, or changed the home's pins. The page reads the home's
 * apps again (appsChanged, usePinnedApps), and, when the news names an app, tells an open app of it (`APP_UPDATED`,
 * `{ slug, liveVersionId }`), so it takes its new version.
 * @param {{ slug?: string | null, liveVersionId?: string | null }} news
 */
export function heardAppsNews({ slug = null, liveVersionId = null } = {}) {
  appsChanged();
  if (slug) window.dispatchEvent(new CustomEvent(APP_UPDATED, { detail: { slug, liveVersionId } }));
}
