// What a script is told when a host call it makes doesn't go through (D-140, amended 2026-12-23). A host's refusal is
// its own kind (HostRefusal), worded for the app's people: a limit, a table or field it lacks, a call this app may not
// make. So is a refusal of the platform's (an error with its status: the data gate's, a document that can't be read).
// Anything else (a program's output, a database's or a provider's error, a path on this server) is never handed to the
// script, which may write it on a record every member reads: it hears one fixed sentence, and the server's log keeps the
// error.

/** A host call's refusal, in words the script may show. */
export class HostRefusal extends Error {
  constructor(message) {
    super(message);
    this.name = "HostRefusal";
  }
}

/** A refusal the script sees, in words for the app's people. */
export const refused = (message) => new HostRefusal(message);

/** What a script hears of a host call that failed for any other reason. */
export const HOST_FAILED = "the server couldn't do this just now, so try again later";

/** Whether an error is a refusal in words for people: a host's, or the platform's, with its status (and a code past 499). */
export const isWorded = (error) =>
  error instanceof HostRefusal || (Number.isInteger(error?.statusCode) && (error.statusCode < 500 || typeof error.code === "string"));

/**
 * The error a script is given for a host call `group.name` that failed: a worded refusal as it is, anything else as
 * HOST_FAILED, the error itself logged for the server.
 * @param {string} group
 * @param {string} name
 * @param {unknown} error
 */
export function hostFailure(group, name, error) {
  if (isWorded(error)) return error;
  console.warn(`An app script's ${group}.${name} failed:`, error);
  return refused(HOST_FAILED);
}

/**
 * The words a host call's failure is kept in where it's answered rather than thrown (a calendar's or a mailbox's
 * problem): a worded refusal's, a connected app's own (its `apps_connected…` code), else HOST_FAILED, the error logged.
 * @param {string} group
 * @param {string} name
 * @param {unknown} error
 */
export const hostWords = (group, name, error) =>
  (String(error?.code || "").startsWith("apps_connected") ? String(error.message) : hostFailure(group, name, error).message);
