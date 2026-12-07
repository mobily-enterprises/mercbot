import { HOME_APPS, publishEachIn } from "@local/notices/server/publishIn";
import { homeIdOf } from "./callOptions.js";

/** The notice of one app changed (its address and its live version now, null once it's gone), or of the list (nulls). */
const newsOf = (app) => ({ type: "apps", slug: app?.slug ?? null, liveVersionId: app?.liveVersionId == null ? null : String(app.liveVersionId) });

/**
 * Everyone with a page open in the home hears that its apps changed (D-35, 2026-12-07), on any server (D-15), when the
 * change's transaction commits, and not if it rolls back: one notice a home, however many people it has. `apps` names
 * the apps that changed, `{ slug, liveVersionId }` each (liveVersionId null for one removed or not published yet), so an
 * open app takes its new version; none for a change of the list itself, such as the pins. Pages read the home's apps
 * again (useChatEvents' `apps`, usePinnedApps) and an open app named reads its version again (appsNotices.js).
 * @param {{ trx: object, context: object }} txOptions the change's transaction
 * @param {Array<{ slug: string, liveVersionId: string | number | null }>} [apps]
 */
export const tellAppsChanged = (txOptions, apps = [null]) => publishEachIn(txOptions, HOME_APPS, homeIdOf(txOptions), apps.map(newsOf));
