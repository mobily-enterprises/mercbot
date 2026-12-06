// What a home puts beyond itself, a copy built on Mercbot may refuse (D-267), as a host does for a home it took down:
// an app's webhook taking a call, a linked calendar's notice bringing its turn forward, and a page published to the
// home's website. Mercbot refuses none of them itself: without a check (`mercbot.publish-check`) everything goes through
// as before. The check is asked before the work, so a refusal does and keeps nothing.

/**
 * What the check is asked about: `kind`, what is being done; `workspaceId`, the home; `subjectId`, what it is about (an
 * app's id for a webhook, a calendar record's id for a notice, the page's bot's id for a publish); `path`, a published
 * page's path in that bot's files (null otherwise); `userId`, the person doing it (null for a call from another service).
 * @typedef {{
 *   kind: "webhook" | "layer-notice" | "publish",
 *   workspaceId: string,
 *   subjectId: string,
 *   path: string | null,
 *   userId: string | null
 * }} PublishItem
 */

/**
 * How a copy built on Mercbot refuses what a home publishes beyond itself (`mercbot.publish-check`, D-267; Mercbot has
 * none, and allows everything). `mayPublish` answers `{ ok: true }` to let it through; anything else refuses it, with
 * `message`, when given, the sentence a person publishing a page sees in place of Mercbot's own. Another service
 * calling a webhook or sending a notice is told only Mercbot's own words. A throw is the server's own failure.
 * @typedef {{ mayPublish: (item: Readonly<PublishItem>) => Promise<{ ok: boolean, message?: string }> }} PublishCheck
 */

/**
 * What a caller asks about: as PublishItem, its ids as strings or numbers, `path` and `userId` left out when none.
 * @typedef {{
 *   kind: PublishItem["kind"],
 *   workspaceId: string | number,
 *   subjectId: string | number,
 *   path?: string | null,
 *   userId?: string | number | null
 * }} AskedItem
 */

/** The kinds of work the check is asked about. */
export const PUBLISH_KINDS = Object.freeze(["webhook", "layer-notice", "publish"]);

const ALLOWED = Object.freeze({ ok: true });
const idOrNull = (value) => (value === undefined || value === null || value === "" ? null : String(value));

/**
 * The way the apps and websites features ask a copy's check (none: everything is allowed), answering `{ ok: true }`, or
 * `{ ok: false, message }` with the check's own sentence, trimmed, or null. An answer that isn't a yes is a refusal.
 * @param {PublishCheck | null | undefined} publishCheck
 * @returns {(item: AskedItem) => Promise<{ ok: true } | { ok: false, message: string | null }>}
 */
export function publishGate(publishCheck) {
  return async function mayPublish({ kind, workspaceId, subjectId, path = null, userId = null }) {
    if (!PUBLISH_KINDS.includes(kind)) throw new Error(`There is no publish check kind "${kind}".`);
    if (!publishCheck) return ALLOWED;
    const item = Object.freeze({
      kind,
      workspaceId: String(workspaceId),
      subjectId: String(subjectId),
      path: idOrNull(path),
      userId: idOrNull(userId)
    });
    const answer = await publishCheck.mayPublish(item);
    if (answer?.ok === true) return ALLOWED;
    const message = typeof answer?.message === "string" ? answer.message.trim() : "";
    return Object.freeze({
      ok: false,
      message: message || null
    });
  };
}
