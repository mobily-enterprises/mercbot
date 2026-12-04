import { resolveActorId, resolveAuditActorId } from "@jskit-ai/kernel/server/actions/actionContributorHelpers";
import { toCamelCase, toSnakeCase } from "@jskit-ai/kernel/shared/support/stringCase";
import { resolveUserScopeValue, resolveWorkspaceScopeValue } from "@jskit-ai/resource-runtime/server";

/** @typedef {import("@jskit-ai/resource-runtime/server/types").ResourceCallOptions} CallOptions */

/**
 * A record as the bots' code has always read its rows: snake_case columns, with the home it
 * belongs to as workspace_id (the field is hidden, and ownership keeps every read in that home).
 * @param {Record<string, unknown>} record
 * @param {string | null} home
 */
export function rowOf(record, home) {
  return { ...Object.fromEntries(Object.entries(record).map(([field, value]) => [toSnakeCase(field), value])), workspace_id: home };
}

// The largest id the bots' tables hold (PostgreSQL's bigint).
const LARGEST_ID = 9223372036854775807n;

/**
 * Whether a value is a row's id as the bots' tables take it: a positive bigint, written plainly. Anything else, one past
 * the bigint too, is no row, so a read by it finds none rather than failing in PostgreSQL. @param {unknown} value
 */
export const isId = (value) => {
  const text = String(value ?? "");
  return /^[1-9]\d{0,18}$/u.test(text) && BigInt(text) <= LARGEST_ID;
};

/** An id as text, or null where there is none (a person whose account went, a chat with no bot of its own). */
export const idOrNull = (value) => (value == null ? null : String(value));

/**
 * The signed-in person's id, or "" for work nobody signed in to (a job, even one done for someone: personOf names them).
 * @param {CallOptions} options
 */
export const signedInId = (options) => String(resolveActorId(options.context) ?? "");

/**
 * Columns as a record's fields, for what callers give in the rows' own names.
 * @param {Record<string, unknown>} columns
 */
export function fieldsOf(columns) {
  return Object.fromEntries(Object.entries(columns).map(([column, value]) => [toCamelCase(column), value]));
}

/** Who and where a call is for, as the bots' repositories read it. */
export function createCallerReaders() {
  /** The home the call works in. @param {CallOptions} options */
  const homeOf = (options) => resolveWorkspaceScopeValue(options.context);

  /**
   * "The person": the signed-in user, or for work done for someone (the reply resumer, a goal, the model's reader)
   * the user it acts for. It picks whose place in a chat a read uses and never widens what the work reaches.
   * @param {CallOptions} options
   */
  function personOf(options) {
    const person = resolveAuditActorId(options.context) ?? resolveUserScopeValue(options.context);
    if (!person) throw new TypeError("A person's place in a chat is read for a person: a signed-in user, or work done for one.");
    return String(person);
  }

  /** A record as its row (rowOf), or null. */
  const asRow = (record, options) => (record ? rowOf(record, homeOf(options)) : null);

  return Object.freeze({
    homeOf,
    personOf,
    asRow
  });
}
