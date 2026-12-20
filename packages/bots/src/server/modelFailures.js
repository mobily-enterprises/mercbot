// A model call's failure, as the AI SDK throws it, and how Mercbot keeps it: the provider's own status (401 for a
// refused key, 429 for its limit, 5xx) is never the page's answer, which would read it as its own (signed out,
// asking too often); it's kept in the log only, scrubbed as failures are kept (failures.js, D-312).

import { scrubbedMessage } from "@local/account/failures";

// The AI SDK marks every error of its own with this symbol (AISDKError.isInstance): a refused key, a used-up limit,
// a provider that fails, retries that ran out.
const AI_SDK_ERROR = Symbol.for("vercel.ai.error");

/**
 * Whether `error` is a model call's failure, as the AI SDK throws it.
 * @param {unknown} error
 */
export function isModelFailure(error) {
  return typeof error === "object" && error !== null && /** @type {Record<symbol, unknown>} */ (error)[AI_SDK_ERROR] === true;
}

/**
 * A failed model call in a few words for the log: its message and the provider's status (the last attempt's, after
 * retries), never the error itself, which carries the request, the person's message included; scrubbed, as the
 * provider's words may say back an address or a key.
 * @param {any} error
 */
export function modelFailure(error) {
  const code = error?.statusCode ?? error?.lastError?.statusCode;
  return scrubbedMessage(`its model call failed${code ? ` (status ${code})` : ""}: ${error?.message || error}`);
}

/**
 * A failure of a bot's or the AI's work in a few words for the log: a model call's account (modelFailure), else the
 * error's own message, scrubbed, as a tool's or a service's words may name what the work was handling.
 * @param {any} error
 */
export function loggedFailure(error) {
  return isModelFailure(error) ? modelFailure(error) : scrubbedMessage(error?.message || error);
}
