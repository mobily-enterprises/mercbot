// The one way bots call Google's own APIs (D-31), with the person's hourly key from Connect apps,
// and what a refusal tells the bot. Every request goes through the account's own fetch, in its Request pace (D-96).

import { ConnectedAppError } from "./connectedApps.js";

/** @typedef {import("./connectedApps.js").AppKey} AppKey */

/**
 * A call to one of Google's APIs with the person's key; a refusal throws what the bot should say.
 * @param {AppKey} key
 * @param {string} url
 * @param {RequestInit} [options]
 */
export async function call(key, url, options = {}) {
  // An id, name or folder the model gave, put into the address: a "." or ".." segment would be resolved away and reach
  // another of Google's endpoints with the person's key, so it's refused before anything is sent.
  if (/(^|\/)(\.|%2e){1,2}(\/|$)/iu.test(String(url).split(/[?#]/u)[0])) {
    throw new ConnectedAppError("An id, name or folder can't be \".\" or \"..\".");
  }
  const response = await key.fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${key.token}`, "content-type": "application/json", ...options.headers },
    signal: AbortSignal.timeout(30000)
  });
  const body = await response.json().catch(() => ({}));
  if (response.status === 403 && /insufficient/iu.test(body.error?.message || "")) {
    throw new ConnectedAppError(
      "This account didn't allow this access when it was signed in (a box on Google's screen was left unticked). Ask the person to sign it in again in Connect apps and allow everything, or use another connected account.",
      {
        person: "Google refused: this account didn't allow it when it was signed in (a box on Google's screen was left unticked). " +
          "Sign it in again in Connect apps and allow everything it asks, then try again."
      }
    );
  }
  if (response.status === 401) throw new ConnectedAppError("Google refused: the connection may need signing in again in Connect apps.");
  // Any other refusal says what Google said, so the bot doesn't send the person to sign in for nothing.
  if (response.status === 403) {
    throw new ConnectedAppError(`Google refused: ${body.error?.message || "this isn't allowed for this account"}.`);
  }
  // An answer with no words of its own is said plainly, never as its bare status code.
  if (!response.ok) {
    throw new ConnectedAppError(body.error?.message ||
      (response.status >= 500 ? "Google had a problem just now. Try again in a few minutes." : "Google refused this without saying why."));
  }
  return body;
}
