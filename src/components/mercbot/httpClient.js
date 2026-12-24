import { DEFAULT_RETRYABLE_CSRF_ERROR_CODES, createHttpClient } from "@jskit-ai/http-runtime/client";
import { serverUrl } from "./serverUrl.js";
import { AUTH_PATHS } from "@jskit-ai/auth-core/shared/authPaths";

// One HTTP client for Mercbot's own API clients (src/components/mercbot/*Api.js, apps/appsApi.js, templatesApi.js), so a
// page reads its CSRF token from the session once, not once for each of them, and an upload sent by fetch or
// XMLHttpRequest (a chat's files, a record's file field) takes the same token rather than reading the session for each
// file (Speed pass). JSKIT's client keeps the token, reads it again when the server refuses it, and asks once for
// requests that need it together. Each server path goes to the app's server (serverUrl: the path itself on the web, the
// server's address inside a phone app, where the client also sends the app's token instead of the cookie). Nothing goes
// anywhere else: JSKIT's client puts the app's token on whatever address it's given, so an address that isn't the
// server's (another host's, one starting "//", or one a browser reads as another host's, "/\host") is refused by
// serverUrl (serverUrl.js) before anything is sent.
export const httpClient = createHttpClient({
  credentials: "include",
  csrf: { sessionPath: AUTH_PATHS.SESSION },
  resolveRequestUrl: (url) => serverUrl(url)
});

/**
 * The page's CSRF token for an upload, read from the session the first time; `fresh` reads it again, after the server
 * refused the one the page had.
 * @param {boolean} [fresh]
 * @returns {Promise<string>}
 */
export const csrfToken = (fresh = false) => httpClient.ensureCsrfToken(fresh).then((token) => String(token || ""));

const REFUSED_TOKEN = new Set(DEFAULT_RETRYABLE_CSRF_ERROR_CODES);

/**
 * Whether an upload's answer is the server refusing its CSRF token (a session renewed since it was read), so it goes
 * again once with a fresh one, as JSKIT's client does for its own requests.
 * @param {number} status
 * @param {any} body the answer's JSON
 */
export const tokenRefused = (status, body) =>
  Number(status) === 403 && REFUSED_TOKEN.has(String(body?.details?.code || body?.code || "").toUpperCase());
