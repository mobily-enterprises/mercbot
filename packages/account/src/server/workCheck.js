// Work a home's apps start by themselves, with nobody pressing anything, a copy built on Mercbot may refuse (D-338), as
// a host does for a person or a home it stopped: an app's job, on its timetable or watching a table; a date field's
// reminder (D-334); a linked calendar's or address book's turn on the layers' schedule (D-254). Mercbot refuses none of
// it itself: without a check (`mercbot.work-check`) all of it runs as before. The check is asked before the work, so
// refused work does nothing: a job's slot passes and its run says why, a reminder is not sent, a turn waits for the next.

/**
 * What the check is asked about: `kind`, what would start (`job`, an app's job; `reminder`, a date field's reminder;
 * `layer-sync`, a linked calendar's or address book's turn); `workspaceId`, the home; `subjectId`, what it is (the job's
 * script id, the reminder's id, the linked calendar's or book's record id); `userId`, the person it runs as (the job's;
 * the person who linked the calendar or book; null for a reminder, which the home's main bot sends, or once they left).
 * @typedef {{
 *   kind: "job" | "reminder" | "layer-sync",
 *   workspaceId: string,
 *   subjectId: string,
 *   userId: string | null
 * }} WorkItem
 */

/**
 * How a copy built on Mercbot refuses work a home's apps start by themselves (`mercbot.work-check`, D-338; Mercbot has
 * none, and allows everything). `mayWork` answers `{ ok: true }` to let it start; anything else refuses it, with
 * `message`, when given, the sentence a job's run keeps in place of Mercbot's own (read in the app's Logic tab, by the
 * home's people; a reminder or a layer's turn keeps none). A throw is the server's own failure, as any other in the loop
 * that asked.
 * @typedef {{ mayWork: (item: Readonly<WorkItem>) => Promise<{ ok: boolean, message?: string }> }} WorkCheck
 */

/** The kinds of work the check is asked about. */
export const WORK_KINDS = Object.freeze(["job", "reminder", "layer-sync"]);

const ALLOWED = Object.freeze({ ok: true });
const idOrNull = (value) => (value === undefined || value === null || value === "" ? null : String(value));

/**
 * The way the apps feature asks a copy's check (none: everything is allowed), answering `{ ok: true }`, or
 * `{ ok: false, message }` with the check's own sentence, trimmed, or null. An answer that isn't a yes is a refusal.
 * @param {WorkCheck | null | undefined} workCheck
 * @returns {(item: { kind: WorkItem["kind"], workspaceId: string | number, subjectId: string | number, userId?: string | number | null }) =>
 *   Promise<{ ok: true } | { ok: false, message: string | null }>}
 */
export function workGate(workCheck) {
  return async function mayWork({ kind, workspaceId, subjectId, userId = null }) {
    if (!WORK_KINDS.includes(kind)) throw new Error(`There is no work check kind "${kind}".`);
    if (!workCheck) return ALLOWED;
    const item = Object.freeze({ kind, workspaceId: String(workspaceId), subjectId: String(subjectId), userId: idOrNull(userId) });
    const answer = await workCheck.mayWork(item);
    if (answer?.ok === true) return ALLOWED;
    const message = typeof answer?.message === "string" ? answer.message.trim() : "";
    return Object.freeze({ ok: false, message: message || null });
  };
}
